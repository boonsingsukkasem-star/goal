import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queueNames, type QueueJobData } from "@goal-app/jobs";
import { VercelQueuePublisher } from "./vercel-queue.publisher";

const { send } = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue({ messageId: "vercel" }) }));
vi.mock("@vercel/queue", () => ({ send }));

const meta = {
  correlationId: "0198b135-d9d0-7000-8000-000000000001",
  requestedAt: "2026-08-16T04:00:00.000Z",
  schemaVersion: 1 as const,
};
const jobs: QueueJobData = {
  "news-ingestion": {
    ...meta,
    type: "ingest-topic",
    query: "football",
    topicKey: "league",
    language: "th",
  },
  "ai-analysis": {
    ...meta,
    type: "analyze-match",
    language: "en",
    fixtureId: 1,
    analysisId: meta.correlationId,
    generationId: meta.correlationId,
    sourceUpdatedAt: meta.requestedAt,
  },
  "football-sync": { ...meta, schemaVersion: 2, type: "sync-live-updates", mode: "scan" },
  notifications: { ...meta, type: "check-push-receipts", receiptIds: ["receipt"] },
};
function setup(nodeEnv = "development", appEnv = "nonprod") {
  const worker = () => ({
    process: vi.fn().mockResolvedValue(undefined),
    recordDeadLetter: vi.fn().mockResolvedValue(undefined),
  });
  const handlers = {
    "ai-analysis": worker(),
    "news-ingestion": worker(),
    "football-sync": worker(),
    notifications: worker(),
  };
  const publisher = new VercelQueuePublisher();
  publisher.configureLocalWorkers(nodeEnv, appEnv, () => handlers);
  return { publisher, handlers };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VERCEL", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
describe("standalone development queue", () => {
  it("runs all workers asynchronously with stable metadata, topic-scoped deduplication and expiry", async () => {
    const { publisher, handlers } = setup();
    const options = { idempotencyKey: "shared", delaySeconds: 2, retentionSeconds: 60 };
    for (const topic of Object.values(queueNames)) {
      const result = await publisher.publish(topic, jobs[topic], options);
      expect(await publisher.publish(topic, jobs[topic], options)).toEqual(result);
    }
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1999);
    expect(handlers.notifications.process).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    for (const topic of Object.values(queueNames)) {
      expect(handlers[topic].process).toHaveBeenCalledTimes(1);
      expect(handlers[topic].process).toHaveBeenCalledWith(jobs[topic], {
        deliveryCount: 1,
        topicName: topic,
        messageId: expect.any(String),
      });
    }
    await vi.advanceTimersByTimeAsync(60_000);
    await publisher.publish("notifications", jobs.notifications, options);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(handlers.notifications.process).toHaveBeenCalledTimes(2);
  });
  it("uses Vercel in a deployment, test runtime or prod environment", async () => {
    for (const [vercel, node, app] of [
      ["1", "development", "nonprod"],
      ["", "test", "nonprod"],
      ["", "development", "prod"],
      ["", "production", "prod"],
    ]) {
      vi.stubEnv("VERCEL", vercel);
      const { publisher } = setup(node, app);
      expect(
        await publisher.publish("notifications", jobs.notifications, { idempotencyKey: "send" }),
      ).toEqual({ messageId: "vercel" });
    }
    expect(send).toHaveBeenCalledTimes(4);
  });
  it("dead-letters permanent AI provider failures immediately and never logs the raw error", async () => {
    const { publisher, handlers } = setup();
    const worker = handlers["news-ingestion"];
    worker.process.mockRejectedValue({
      code: "insufficient_quota",
      message: "private-billing-link",
    });
    const { messageId } = await publisher.publish("news-ingestion", jobs["news-ingestion"], {
      idempotencyKey: "news",
    });
    await vi.runAllTimersAsync();
    expect(worker.process).toHaveBeenCalledTimes(1);
    expect(worker.recordDeadLetter).toHaveBeenCalledWith(
      jobs["news-ingestion"],
      expect.objectContaining({ messageId, deliveryCount: 1 }),
      expect.objectContaining({ message: "OPENAI_QUOTA_EXHAUSTED" }),
    );
    expect(
      JSON.stringify([vi.mocked(console.warn).mock.calls, vi.mocked(console.error).mock.calls]),
    ).not.toContain("private-billing-link");
  });
  it("retries a transient failure with the original message ID and caps deliveries", async () => {
    const { publisher, handlers } = setup();
    const worker = handlers.notifications;
    worker.process.mockRejectedValue(new Error("secret token"));
    const { messageId } = await publisher.publish("notifications", jobs.notifications, {
      idempotencyKey: "notify",
    });
    await vi.runAllTimersAsync();
    expect(worker.process).toHaveBeenCalledTimes(8);
    expect(worker.recordDeadLetter).toHaveBeenCalledWith(
      jobs.notifications,
      expect.objectContaining({ messageId, deliveryCount: 8 }),
      expect.objectContaining({ message: "NOTIFICATION_JOB_FAILED" }),
    );
  });
  it("lets the AI ledger decide terminal status even after repeated storage outages", async () => {
    const { publisher, handlers } = setup();
    const worker = handlers["ai-analysis"];
    for (let i = 0; i < 8; i++) worker.process.mockRejectedValueOnce(new Error("storage down"));
    const { messageId } = await publisher.publish("ai-analysis", jobs["ai-analysis"], {
      idempotencyKey: "ai",
      retentionSeconds: 24 * 60 * 60,
    });
    await vi.runAllTimersAsync();
    expect(worker.process).toHaveBeenCalledTimes(9);
    expect(worker.process).toHaveBeenLastCalledWith(
      jobs["ai-analysis"],
      expect.objectContaining({ messageId, deliveryCount: 9 }),
    );
    expect(worker.recordDeadLetter).not.toHaveBeenCalled();
  });
  it("honors a football provider retry delay and cancels outstanding timers on shutdown", async () => {
    const { publisher, handlers } = setup();
    const worker = handlers["football-sync"];
    worker.process.mockRejectedValueOnce({ retryAfterSeconds: 2 });
    await publisher.publish("football-sync", jobs["football-sync"], { idempotencyKey: "match" });
    await vi.advanceTimersByTimeAsync(1999);
    expect(worker.process).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.process).toHaveBeenCalledTimes(2);
    await publisher.publish("notifications", jobs.notifications, {
      idempotencyKey: "notify",
      delaySeconds: 5,
    });
    await publisher.onModuleDestroy();
    await vi.runAllTimersAsync();
    expect(handlers.notifications.process).not.toHaveBeenCalled();
  });
});
