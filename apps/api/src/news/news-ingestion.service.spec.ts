import type { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";

import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { Environment } from "../config/environment";
import type { NotificationsService } from "../notifications/notifications.service";
import type { RuntimeCacheService } from "../platform/cache/runtime-cache.service";
import { NewsIngestionService } from "./news-ingestion.service";
import type { OpenAiNewsService } from "./openai-news.service";

const job = {
  correlationId: "0198b135-d9d0-7000-8000-000000000001",
  language: "th",
  query: "football breaking news",
  requestedAt: "2026-08-16T04:00:00.000Z",
  schemaVersion: 1,
  topicKey: "global:breaking",
  type: "ingest-topic",
} as const;

const article = {
  category: "breaking",
  confidence: 0.9,
  discoveredAt: "2026-08-16T04:01:00.000Z",
  entities: [],
  headline: "Major football update",
  importance: 90,
  inputTokens: 100,
  isBreaking: true,
  language: "th",
  model: "gpt-5.6-sol",
  outputTokens: 50,
  primaryUrl: "https://bbc.com/sport/football/story",
  searchResponseId: "resp_search",
  sourceFingerprint: "a".repeat(64),
  sources: [
    {
      domain: "bbc.com",
      position: 1,
      title: "Major football update",
      url: "https://bbc.com/sport/football/story",
    },
  ],
  summary: "A concise cited summary",
  summaryBullets: ["Confirmed update"],
  summaryResponseId: "resp_summary",
  topicKey: "global:breaking",
} as const;

const metadata = { deliveryCount: 1, messageId: "message-news-1" };
const articleId = "0198b135-d9d0-7000-8000-000000000009";
const claim = {
  data: [{ outcome: "claimed", should_process: true, attempt_count: 2 }],
  error: null,
};
const completed = { data: { outcome: "completed", articleIds: [articleId] }, error: null };

function setup() {
  const rpc = vi.fn().mockResolvedValueOnce(claim);
  const research = vi.fn().mockResolvedValue([article]);
  const stageNewsNotifications = vi.fn().mockResolvedValue(undefined);
  const expireTag = vi.fn().mockResolvedValue(undefined);
  const service = new NewsIngestionService(
    { get: () => 100 } as unknown as ConfigService<Environment, true>,
    { getClient: () => ({ rpc }) } as unknown as SupabaseAdminService,
    { research } as unknown as OpenAiNewsService,
    { stageNewsNotifications } as unknown as NotificationsService,
    { expireTag } as unknown as RuntimeCacheService,
  );
  return { rpc, research, stageNewsNotifications, expireTag, service };
}

describe("NewsIngestionService", () => {
  it("commits the articles, run and ledger under the claimed attempt before fanout", async () => {
    const { service, rpc, expireTag, stageNewsNotifications } = setup();
    rpc.mockResolvedValueOnce(completed);
    await service.process(job, metadata);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenNthCalledWith(1, "reserve_news_ingestion_v2", {
      p_correlation_id: job.correlationId,
      p_daily_limit: 100,
      p_language: job.language,
      p_topic_key: job.topicKey,
      p_message_id: metadata.messageId,
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "finish_news_ingestion_v2", {
      p_correlation_id: job.correlationId,
      p_attempt_count: 2,
      p_message_id: metadata.messageId,
      p_delivery_count: 1,
      p_payload: job,
      p_articles: [article],
      p_error_code: null,
      p_terminal: false,
    });
    expect(expireTag).toHaveBeenCalledWith("news");
    expect(stageNewsNotifications).toHaveBeenCalledWith(articleId);
  });

  it.each(["already_processed", "completed", "budget_exhausted", "terminal_failure"])(
    "does not generate for %s",
    async (outcome) => {
      const { service, rpc, research } = setup();
      rpc
        .mockReset()
        .mockResolvedValueOnce({ data: [{ outcome, should_process: false }], error: null });
      await service.process(job, metadata);
      expect(research).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledOnce();
    },
  );

  it("does not acknowledge a live claim while a previous worker may still be committing", async () => {
    const { service, rpc, research } = setup();
    rpc.mockReset().mockResolvedValueOnce({
      data: [{ outcome: "in_progress", should_process: false }],
      error: null,
    });
    await expect(service.process(job, metadata)).rejects.toThrow();
    expect(research).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: { message: "storage unavailable" } },
    { data: [{ outcome: "claimed", should_process: true }], error: null },
    { data: [{ outcome: "claimed", should_process: true, attempt_count: 0 }], error: null },
  ])("does not start research without a valid database claim", async (response) => {
    const { service, rpc, research } = setup();
    rpc.mockReset().mockResolvedValueOnce(response);
    await expect(service.process(job, metadata)).rejects.toThrow("temporarily unavailable");
    expect(research).not.toHaveBeenCalled();
  });

  it("keeps a committed job completed if cache or notification staging is down", async () => {
    const { service, rpc, expireTag, stageNewsNotifications } = setup();
    rpc.mockResolvedValueOnce(completed);
    expireTag.mockRejectedValue(new Error("offline"));
    stageNewsNotifications.mockRejectedValue(new Error("offline"));
    await service.process(job, metadata);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(stageNewsNotifications).toHaveBeenCalledOnce();
  });

  it("does not count an in-progress poll as a new provider attempt", async () => {
    const { service, rpc, research } = setup();
    rpc.mockResolvedValueOnce(completed);
    await service.process(job, { ...metadata, deliveryCount: 10 });
    expect(research).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[1]?.[1]).toMatchObject({ p_attempt_count: 2, p_delivery_count: 10 });
  });

  it("does not exceed the provider budget if the eighth commit never arrived", async () => {
    const { service, rpc, research } = setup();
    rpc
      .mockReset()
      .mockResolvedValueOnce({
        data: [{ outcome: "retry", should_process: true, attempt_count: 9 }],
        error: null,
      })
      .mockResolvedValueOnce({ data: { outcome: "failed" }, error: null });
    await service.process(job, { ...metadata, deliveryCount: 12 });
    expect(research).not.toHaveBeenCalled();
    expect(rpc.mock.calls[1]?.[1]).toMatchObject({
      p_terminal: true,
      p_attempt_count: 9,
      p_error_code: "GENERATION_FAILED",
    });
  });

  it("preserves retry while a terminal failure commit is unconfirmed and skips a committed redelivery", async () => {
    const { service, rpc, research } = setup();
    research.mockRejectedValue({ status: 401, code: "invalid_api_key" });
    rpc
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        data: [{ should_process: false, outcome: "already_processed" }],
        error: null,
      });
    await expect(service.process(job, metadata)).rejects.toThrow("temporarily unavailable");
    await service.process(job, { ...metadata, deliveryCount: 2 });
    expect(research).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[1]?.[1]).toMatchObject({
      p_terminal: true,
      p_error_code: "OPENAI_KEY_INVALID",
    });
    expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
  });

  it.each(["already_processed", "stale_attempt"])(
    "does not stage alerts for %s",
    async (outcome) => {
      const { service, rpc, stageNewsNotifications, expireTag } = setup();
      rpc.mockResolvedValueOnce({ data: { outcome }, error: null });
      await service.process(job, metadata);
      expect(stageNewsNotifications).not.toHaveBeenCalled();
      expect(expireTag).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledTimes(2);
    },
  );

  it("replays only the commit on a lost reply and skips generation on redelivery", async () => {
    const { service, rpc, research, stageNewsNotifications } = setup();
    rpc
      .mockRejectedValueOnce(new Error("lost reply"))
      .mockResolvedValueOnce({ data: { outcome: "already_processed" }, error: null })
      .mockResolvedValueOnce({
        data: [{ should_process: false, outcome: "already_processed" }],
        error: null,
      });
    await service.process(job, metadata);
    await service.process(job, { ...metadata, deliveryCount: 2 });
    expect(research).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
    expect(stageNewsNotifications).not.toHaveBeenCalled();
  });

  it.each([
    { data: false, error: null },
    { data: null, error: { message: "private database error" } },
  ])("leaves an uncertain commit retryable without claiming success", async (response) => {
    const { service, rpc, research, stageNewsNotifications, expireTag } = setup();
    rpc.mockResolvedValue(response);
    await expect(service.process(job, metadata)).rejects.toThrow("temporarily unavailable");
    expect(research).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
    expect(stageNewsNotifications).not.toHaveBeenCalled();
    expect(expireTag).not.toHaveBeenCalled();
  });

  it.each([
    {
      code: "OPENAI_QUOTA_EXHAUSTED",
      cause: new Error(
        "429 You have no credits remaining. Add credits to continue using the API at sk-private",
      ),
    },
    {
      code: "OPENAI_KEY_EXPIRED",
      cause: { status: 401, error: { code: "expired_secret_key", message: "Expired sk-private" } },
    },
  ])(
    "commits the sanitized $code failure and dead letter once without another provider call",
    async ({ code, cause }) => {
      const { service, rpc, research, stageNewsNotifications } = setup();
      research.mockRejectedValue(cause);
      rpc
        .mockResolvedValueOnce({ data: null, error: { message: "storage sk-private" } })
        .mockResolvedValueOnce({ data: { outcome: "failed" }, error: null })
        .mockResolvedValueOnce({
          data: [{ should_process: false, outcome: "already_processed" }],
          error: null,
        });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await service.process(job, metadata);
        await service.process(job, { ...metadata, deliveryCount: 2 });
        expect(JSON.stringify(log.mock.calls)).toContain(code);
        expect(JSON.stringify(log.mock.calls)).not.toContain("sk-private");
      } finally {
        log.mockRestore();
      }
      expect(research).toHaveBeenCalledOnce();
      expect(rpc).toHaveBeenNthCalledWith(
        2,
        "finish_news_ingestion_v2",
        expect.objectContaining({
          p_error_code: code,
          p_terminal: true,
          p_articles: [],
          p_payload: job,
        }),
      );
      expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
      expect(JSON.stringify(rpc.mock.calls)).not.toContain("sk-private");
      expect(stageNewsNotifications).not.toHaveBeenCalled();
    },
  );

  it("retries transient provider errors but stores the final failure atomically at the cap", async () => {
    const { service, rpc, research } = setup();
    research.mockRejectedValue({ status: 429, code: "rate_limit_exceeded" });
    rpc
      .mockResolvedValueOnce({ data: { outcome: "retryable_failure" }, error: null })
      .mockResolvedValueOnce({
        data: [{ outcome: "retry", should_process: true, attempt_count: 8 }],
        error: null,
      })
      .mockResolvedValueOnce({ data: { outcome: "failed" }, error: null });
    await expect(service.process(job, metadata)).rejects.toMatchObject({
      message: "OPENAI_RATE_LIMITED",
      retryable: true,
    });
    await service.process(job, { ...metadata, deliveryCount: 8 });
    expect(rpc.mock.calls[1]?.[1]).toMatchObject({ p_terminal: false });
    expect(rpc.mock.calls[3]?.[1]).toMatchObject({ p_terminal: true, p_attempt_count: 8 });
  });
});
