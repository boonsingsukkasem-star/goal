import type { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";
import { newsIngestionJobSchema } from "@goal-app/jobs";

import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { Environment } from "../config/environment";
import type { FootballProviderEntityService } from "../football/football-provider-entity.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";
import { NewsCronService } from "./news-cron.service";

describe("NewsCronService", () => {
  function setup(runs: Record<string, unknown>[] = [], readError = false) {
    const values = {
      CRON_SECRET: "cron-secret",
      NEWS_GLOBAL_TOPICS: [] as string[],
      NEWS_INGESTION_LANGUAGES: ["th"],
      NEWS_MAX_TOPICS_PER_RUN: 10,
    };
    const config = {
      get: vi.fn((key: keyof typeof values) => values[key]),
    } as unknown as ConfigService<Environment, true>;
    const rpc = vi.fn().mockImplementation(async (name: string) => {
      if (name === "try_acquire_cron_lock") return { data: true, error: null };
      if (name === "get_news_ingestion_topics_v2") {
        return {
          data: [{ entity_id: 8, entity_type: "team", priority: 10, topic_key: "team:8" }],
          error: null,
        };
      }
      if (name === "purge_expired_news") return { data: 0, error: null };
      return { data: true, error: null };
    });
    const newsQuery = {
      not: vi.fn(() => newsQuery),
      eq: vi.fn(() => newsQuery),
      gte: vi.fn(() => newsQuery),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      order: vi.fn(() => newsQuery),
      select: vi.fn(() => newsQuery),
    };
    const history = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi
        .fn()
        .mockResolvedValue({ data: runs, count: runs.length, error: readError ? {} : null }),
    };
    const from = vi.fn((table: string) => (table === "news_ingestion_runs" ? history : newsQuery));
    const supabase = {
      getClient: () => ({ from, rpc }),
    } as unknown as SupabaseAdminService;
    const footballEntities = {
      getMany: vi.fn().mockResolvedValue(
        new Map([
          [
            "team:8",
            {
              entityType: "team",
              founded: 1892,
              id: 8,
              imageUrl: null,
              name: "Liverpool",
              shortCode: "LIV",
            },
          ],
        ]),
      ),
    } as unknown as FootballProviderEntityService;
    const publish = vi.fn().mockResolvedValue(undefined);
    const queue = { publish } as unknown as VercelQueuePublisher;
    const notifications = {
      stageNewsNotifications: vi.fn(),
    } as unknown as NotificationsService;

    const service = new NewsCronService(config, supabase, footballEntities, queue, notifications);
    return { service, footballEntities, queue, publish, history, rpc, from, values, newsQuery };
  }

  const failed = {
    topic_key: "team:8",
    status: "failed",
    correlation_id: "0198b135-d9d0-7000-8000-000000000002",
    error_code: "OPENAI_QUOTA_EXHAUSTED",
  };

  it("resolves favorite topics and keeps the scheduled daily key unchanged", async () => {
    const { service, footballEntities, queue, from, newsQuery } = setup([failed]);
    const result = await service.enqueue("Bearer cron-secret");
    expect(newsQuery.not).toHaveBeenCalledWith(
      "headline",
      "imatch",
      expect.stringContaining("ไม่พบ"),
    );

    expect(footballEntities.getMany).toHaveBeenCalledWith([{ entityId: 8, entityType: "team" }], {
      recentLeagues: true,
    });
    expect(queue.publish).toHaveBeenCalledWith(
      "news-ingestion",
      expect.objectContaining({
        entityId: 8,
        entityName: "Liverpool",
        query: "Liverpool football latest news injury transfer lineup interview",
      }),
      expect.objectContaining({
        idempotencyKey: expect.stringMatching(/^news-ingestion:team:8:\d{4}-\d{2}-\d{2}$/),
      }),
    );
    expect(from).not.toHaveBeenCalledWith("news_ingestion_runs");
    expect(result).toMatchObject({ enqueued: 1, skipped: false });
  });

  it("qualifies same-name leagues, teams and players while keeping the catalog IDs", async () => {
    const { service, footballEntities, rpc, publish } = setup();
    rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
      data: [
        { entity_id: 2257, entity_type: "league", topic_key: "league:2257" },
        { entity_id: 8, entity_type: "team", topic_key: "team:8" },
        { entity_id: 11, entity_type: "player", topic_key: "player:11" },
      ],
      error: null,
    });
    vi.mocked(footballEntities.getMany).mockResolvedValueOnce(
      new Map([
        [
          "league:2257",
          {
            entityType: "league",
            id: 2257,
            name: "Premier League",
            country: "Wales",
            imageUrl: null,
            shortCode: null,
            type: "League",
          },
        ],
        [
          "team:8",
          {
            entityType: "team",
            id: 8,
            name: "Arsenal",
            recentLeague: { name: "Premier League", country: "England" },
            shortCode: null,
            founded: null,
            imageUrl: null,
          },
        ],
        [
          "player:11",
          {
            entityType: "player",
            id: 11,
            displayName: "Alex Smith",
            dateOfBirth: "1993-02-09",
            imageUrl: null,
          },
        ],
      ]),
    );
    await service.enqueue("Bearer cron-secret");
    const jobs = publish.mock.calls.map(([, job]) => newsIngestionJobSchema.parse(job));
    expect(jobs[0]).toMatchObject({
      entityName: "Premier League",
      topicKey: "league:2257",
      query: expect.stringContaining("Premier League (Wales)"),
    });
    expect(jobs[1]?.query).toContain("Arsenal (recent league: Premier League, England)");
    expect(jobs[2]?.query).toContain("Alex Smith (born 1993)");
    expect(jobs[2]?.query).not.toContain("02-09");
  });

  it("reserves just one full-budget slot for a resolved favorite, preserving global order and day keys", async () => {
    const { service, values, publish, rpc } = setup();
    values.NEWS_GLOBAL_TOPICS = ["breaking news", "transfers", "injuries"];
    values.NEWS_MAX_TOPICS_PER_RUN = 2;
    values.NEWS_INGESTION_LANGUAGES = ["th", "en"];
    for (let index = 0; index < 2; index++) {
      await expect(service.enqueue("Bearer cron-secret")).resolves.toMatchObject({ enqueued: 2 });
    }
    expect(rpc).toHaveBeenCalledWith("get_news_ingestion_topics_v2", {
      p_limit: 1,
      p_favorites_only: true,
    });
    expect(publish.mock.calls.map(([, topic]) => topic.query)).toEqual([
      "breaking news",
      "Liverpool football latest news injury transfer lineup interview",
      "breaking news",
      "Liverpool football latest news injury transfer lineup interview",
    ]);
    expect(publish.mock.calls[0]![2]).toEqual(publish.mock.calls[2]![2]);
    expect(publish.mock.calls[1]![2]).toEqual(publish.mock.calls[3]![2]);
  });

  it.each(["none", "unresolved", "lookup-failed"])(
    "keeps all global topics when the optional favorite is %s",
    async (reason) => {
      const { service, values, publish, rpc, footballEntities } = setup();
      values.NEWS_GLOBAL_TOPICS = ["breaking news", "transfers"];
      values.NEWS_MAX_TOPICS_PER_RUN = 2;
      if (reason === "unresolved")
        vi.mocked(footballEntities.getMany).mockResolvedValueOnce(new Map());
      else
        rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
          data: [],
          error: reason === "none" ? null : { message: "offline" },
        });
      await expect(service.enqueue("Bearer cron-secret")).resolves.toMatchObject({ enqueued: 2 });
      expect(publish.mock.calls.map(([, topic]) => topic.query)).toEqual(values.NEWS_GLOBAL_TOPICS);
    },
  );

  it("leaves a single global slot alone and bounds ordinary mixed topic lookups to spare capacity", async () => {
    const { service, values, publish, rpc } = setup();
    values.NEWS_GLOBAL_TOPICS = ["breaking news", "transfers"];
    values.NEWS_MAX_TOPICS_PER_RUN = 1;
    await service.enqueue("Bearer cron-secret");
    expect(rpc).not.toHaveBeenCalledWith("get_news_ingestion_topics_v2", expect.anything());
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]![1].query).toBe("breaking news");
    values.NEWS_MAX_TOPICS_PER_RUN = 4;
    await service.enqueue("Bearer cron-secret");
    expect(rpc).toHaveBeenCalledWith("get_news_ingestion_topics_v2", {
      p_limit: 2,
      p_favorites_only: false,
    });
    expect(publish.mock.calls.slice(1).map(([, topic]) => topic.query)).toEqual([
      "breaking news",
      "transfers",
      "Liverpool football latest news injury transfer lineup interview",
    ]);
  });

  it.each([
    "OPENAI_QUOTA_EXHAUSTED",
    "OPENAI_KEY_INVALID",
    "OPENAI_KEY_EXPIRED",
    "OPENAI_ACCESS_DENIED",
  ])("can manually retry %s with a stable, distinct job after recovery", async (error_code) => {
    const { service, publish, history } = setup([{ ...failed, error_code }]);
    for (let i = 0; i < 2; i++) {
      await expect(service.enqueue("Bearer cron-secret", "retry-refused")).resolves.toMatchObject({
        enqueued: 1,
      });
    }
    const [, job, options] = publish.mock.calls[0]!;
    expect(newsIngestionJobSchema.parse(job).correlationId).not.toBe(failed.correlation_id);
    expect(options.idempotencyKey).toBe("news-retry:" + failed.correlation_id);
    expect(publish.mock.calls[1]![1].correlationId).toBe(job.correlationId);
    expect(publish.mock.calls[1]![2]).toEqual(options);
    expect(history.in).toHaveBeenCalledWith("topic_key", ["team:8"]);
    const day = job.requestedAt.slice(0, 10) + "T00:00:00.000Z";
    expect(history.gte).toHaveBeenCalledWith("created_at", day);
    expect(history.lt).toHaveBeenCalledWith(
      "created_at",
      new Date(Date.parse(day) + 86400000).toISOString(),
    );
  });

  it.each([
    { runs: [] },
    { runs: [{ ...failed, topic_key: "team:9" }] },
    { runs: [{ ...failed, error_code: "OPENAI_RATE_LIMITED" }] },
    { runs: [{ ...failed, status: "completed" }, failed] },
    { runs: [{ ...failed, status: "running" }, failed] },
    { runs: [{ ...failed, status: "budget_exhausted" }, failed] },
    { runs: [failed, { ...failed, status: "completed" }] },
  ])(
    "skips absent, already covered and non-terminal topics during manual recovery %#",
    async ({ runs }) => {
      const { service, publish } = setup(runs);
      await expect(service.enqueue("Bearer cron-secret", "retry-refused")).resolves.toMatchObject({
        enqueued: 0,
      });
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it("fails closed when manual retry history is unavailable and releases the lock", async () => {
    const { service, publish, rpc } = setup([], true);
    await expect(service.enqueue("Bearer cron-secret", "retry-refused")).rejects.toMatchObject({
      status: 503,
    });
    expect(publish).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenLastCalledWith("release_cron_lock", expect.anything());
  });

  it("requires cron authorization before looking up failed jobs", async () => {
    const { service, rpc, publish } = setup([failed]);
    await expect(service.enqueue("Bearer wrong", "retry-refused")).rejects.toMatchObject({
      status: 401,
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("does not retry when the database truncated today's history", async () => {
    const { service, history, publish } = setup([failed]);
    history.limit.mockResolvedValueOnce({ data: [failed], count: 2, error: null });
    await expect(service.enqueue("Bearer cron-secret", "retry-refused")).rejects.toMatchObject({
      status: 503,
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("uses the newest refusal as the parent after another unsuccessful retry", async () => {
    const latest = { ...failed, correlation_id: "0198b135-d9d0-7000-8000-000000000009" };
    const { service, publish } = setup([latest, failed]);
    await service.enqueue("Bearer cron-secret", "retry-refused");
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]![2].idempotencyKey).toBe("news-retry:" + latest.correlation_id);
  });
});
