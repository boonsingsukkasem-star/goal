import {
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { describe, expect, it, vi } from "vitest";

import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { SupabaseUserService } from "../auth/supabase-user.service";
import type { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";
import { UpdateNotificationPreferencesDto } from "./notifications.dto";
import { NotificationsService } from "./notifications.service";

const payload = {
  correlationId: "0198b135-d9d0-7000-8000-000000000001",
  generationId: "0198b135-d9d0-7000-8000-000000000002",
  notificationId: "0198b135-d9d0-7000-8000-000000000003",
  requestedAt: "2026-08-16T04:00:00.000Z",
  schemaVersion: 1,
  type: "send-notification",
} as const;

function setup(publish: ReturnType<typeof vi.fn>) {
  const rpc = vi.fn(async (name: string) => {
    if (name === "try_acquire_cron_lock") return { data: true, error: null };
    if (name === "get_pending_notification_outbox") {
      return {
        data: [
          {
            event_key: "notification:event:v1",
            outbox_id: "0198b135-d9d0-7000-8000-000000000004",
            payload,
            publish_attempts: 0,
          },
        ],
        error: null,
      };
    }
    return { data: true, error: null };
  });
  const config = {
    get: (key: string) => (key === "CRON_SECRET" ? "a-production-cron-secret" : undefined),
  };
  const supabase = { getClient: () => ({ rpc }) } as unknown as SupabaseAdminService;
  const userData = { getClient: () => ({ rpc }) } as unknown as SupabaseUserService;
  const queue = { publish } as unknown as VercelQueuePublisher;
  return { rpc, service: new NotificationsService(config as never, supabase, userData, queue) };
}

describe("NotificationsService preferences", () => {
  const principal = {
    accessToken: "test",
    email: "test@example.org",
    expiresAt: 1,
    providers: [],
    userId: payload.generationId,
  };

  it("binds uncertain registration and cancellation to one owner-scoped attempt", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            device_id: payload.notificationId,
            device_enabled: true,
            device_platform: "android",
            wake_dispatcher: true,
            device_last_seen_at: new Date().toISOString(),
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "P0002" } });
    const getClient = vi.fn(() => ({ rpc }));
    const service = new NotificationsService(
      { get: vi.fn() } as never,
      {} as never,
      { getClient } as never,
      {} as never,
    );
    const registrationId = payload.correlationId;
    const dispatch = vi
      .spyOn(service, "dispatchPending")
      .mockResolvedValue({ attempted: 0, failed: 0, published: 0, skipped: false });
    await service.registerDevice(
      {
        registrationId,
        expoPushToken: "ExpoPushToken[test]",
        platform: "android",
        timezone: "Asia/Bangkok",
      },
      principal,
    );
    expect(rpc).toHaveBeenCalledWith(
      "register_my_push_device_attempt",
      expect.objectContaining({ p_registration_id: registrationId }),
    );
    expect(dispatch).toHaveBeenCalledOnce();
    await expect(service.disableMyPushToken(registrationId, principal)).resolves.toEqual({
      disabled: true,
    });
    expect(getClient).toHaveBeenCalledWith(principal);
    expect(rpc).toHaveBeenCalledWith("cancel_my_push_registration", {
      p_registration_id: registrationId,
    });
    await expect(service.disableMyPushToken(registrationId, principal)).rejects.toThrow();
  });

  it.each([false, true])(
    "reports protected push delivery configuration (%s) separately from registration",
    async (enabled) => {
      const rpc = vi.fn().mockResolvedValue({
        data: [
          {
            device_id: payload.generationId,
            device_platform: "android",
            device_enabled: true,
            device_last_seen_at: "2026-12-30T07:00:00+00:00",
          },
        ],
        error: null,
      });
      const config = {
        get: (name: string) =>
          enabled && name === "EXPO_PUSH_ACCESS_TOKEN" ? "test-push-delivery-token" : undefined,
      };
      const userData = { getClient: () => ({ rpc }) } as unknown as SupabaseUserService;
      const service = new NotificationsService(config as never, {} as never, userData, {} as never);
      const result = await service.registerDevice(
        {
          expoPushToken: "ExpoPushToken[test]",
          platform: "android",
          timezone: "Asia/Bangkok",
        },
        principal,
      );
      expect(result).toEqual({
        deliveryConfigured: enabled,
        device: {
          id: payload.generationId,
          enabled: true,
          platform: "android",
          lastSeenAt: "2026-12-30T07:00:00.000Z",
        },
      });
    },
  );

  it("marks a notification read as the signed-in user and preserves its first timestamp", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "2026-12-31T08:12:00.465+00:00", error: null });
    const getClient = vi.fn(() => ({ rpc }));
    const service = new NotificationsService(
      {} as never,
      {} as never,
      { getClient } as never,
      {} as never,
    );
    await expect(service.markRead(payload.notificationId, principal)).resolves.toEqual({
      id: payload.notificationId,
      readAt: "2026-12-31T08:12:00.465Z",
    });
    expect(getClient).toHaveBeenCalledWith(principal);
    expect(rpc).toHaveBeenCalledWith("mark_my_notification_read", {
      p_notification_id: payload.notificationId,
    });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(service.markRead(payload.notificationId, principal)).rejects.toMatchObject({
      status: 404,
    });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    await expect(service.markRead(payload.notificationId, principal)).rejects.toMatchObject({
      status: 503,
    });
  });

  it("keeps article links and precise Postgres timestamps when paging through history", async () => {
    const first = {
      id: payload.notificationId,
      article_id: payload.correlationId,
      language: "en",
      category: "breaking_news",
      fixture_id: null,
      created_at: "2026-12-30T01:00:00.000000+00:00",
      inbox_at: "2026-12-30T07:00:00.123456+00:00",
      read_at: null,
      title: "News",
      body: "Latest result",
      status: "sent",
    };
    const second = {
      ...first,
      id: payload.generationId,
      article_id: null,
      fixture_id: 42,
      category: "ai_context",
      analysis_id: payload.generationId,
      language: "en",
    };
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(() => query),
      or: vi.fn(() => query),
      then: vi
        .fn()
        .mockImplementationOnce((resolve) => resolve({ data: [first, second], error: null }))
        .mockImplementationOnce((resolve) => resolve({ data: [second], error: null })),
    };
    const tail = {
      select: vi.fn(() => tail),
      eq: vi.fn(() => tail),
      is: vi.fn(() => tail),
      or: vi.fn(() => tail),
      abortSignal: vi.fn(() => tail),
      retry: vi.fn(async () => ({ count: 3, error: null })),
    };
    const from = vi
      .fn()
      .mockReturnValueOnce(query)
      .mockReturnValueOnce(tail)
      .mockReturnValueOnce(query);
    const userData = { getClient: () => ({ from }) } as unknown as SupabaseUserService;
    const service = new NotificationsService({} as never, {} as never, userData, {} as never);
    const page = await service.listHistory({ limit: 1 }, principal);
    expect(page.unreadCount).toBe(4);
    expect(tail.is).toHaveBeenCalledWith("read_at", null);
    expect(tail.eq).toHaveBeenCalledWith("user_id", principal.userId);
    expect(page.data).toMatchObject([
      { articleId: first.article_id, fixtureId: null, language: "en" },
    ]);
    expect(page.nextCursor).toBeTruthy();
    const next = await service.listHistory({ limit: 1, cursor: page.nextCursor! }, principal);
    expect(next).not.toHaveProperty("unreadCount");
    expect(tail.or).toHaveBeenCalledWith(expect.stringContaining("inbox_at.lt." + first.inbox_at));
    expect(page.data[0]?.createdAt).toBe("2026-12-30T07:00:00.123Z");
    expect(query.order).toHaveBeenNthCalledWith(1, "inbox_at", { ascending: false });
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining("inbox_at.lt." + first.inbox_at));
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining("inbox_at.eq." + first.inbox_at));
    expect(query.select).toHaveBeenCalledWith(expect.stringContaining("inbox_at"));
    expect(query.select).toHaveBeenCalledWith(
      expect.stringContaining("analysis_id:data->>analysisId"),
    );
    expect(query.select).toHaveBeenCalledWith(expect.stringContaining("language:data->>language"));
    expect(next).toMatchObject({
      data: [{ fixtureId: 42, analysisId: payload.generationId, language: "en" }],
      nextCursor: null,
    });
  });

  function preferences() {
    const row = {
      ai_context: true,
      allow_live_during_quiet_hours: false,
      goal: true,
      halftime_fulltime: true,
      kickoff_reminder: true,
      lineup: false,
      news_breaking: true,
      quiet_hours_enabled: true,
      quiet_hours_end: "07:00:00",
      quiet_hours_start: "23:30:00",
      red_card: true,
      substitution: false,
      timezone: "UTC",
      trending_news: false,
      yellow_card: true,
    };
    const query = {
      eq: vi.fn(() => query),
      select: vi.fn(() => query),
      maybeSingle: vi.fn(async () => ({ data: row, error: null })),
      single: vi.fn(async () => ({ data: row, error: null })),
      update: vi.fn((patch: Partial<typeof row>) => {
        Object.assign(row, patch);
        return query;
      }),
    };
    const rpc = vi
      .fn()
      .mockImplementation(async (_name: string, { p_patch }: { p_patch: Partial<typeof row> }) => ({
        data: { preferences: { ...row, ...p_patch }, rescheduled: 0 },
        error: null,
      }));
    const userData = {
      getClient: () => ({ from: () => query, rpc }),
    } as unknown as SupabaseUserService;
    const service = new NotificationsService({} as never, {} as never, userData, {} as never);
    return { query, rpc, service, row };
  }

  it("only writes supplied fields from a transformed DTO and preserves false", async () => {
    const { query, rpc, service } = preferences();
    const input = plainToInstance(UpdateNotificationPreferencesDto, {
      goal: false,
      timezone: "Asia/Bangkok",
    });
    await expect(service.updatePreferences(input, principal)).resolves.toMatchObject({
      goal: false,
      timezone: "Asia/Bangkok",
      quietHoursStart: "23:30",
      aiContext: true,
    });
    expect(query.update).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("update_my_notification_preferences", {
      p_patch: { goal: false, timezone: "Asia/Bangkok" },
    });
  });

  it("does not write first or dispatch when rescheduling fails", async () => {
    const { query, rpc, service } = preferences();
    const dispatch = vi.spyOn(service, "dispatchPending");
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    await expect(
      service.updatePreferences({ quietHoursEnabled: false }, principal),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(query.update).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    await expect(service.getPreferences(principal)).resolves.toMatchObject({
      quietHoursEnabled: true,
    });
  });

  it("wakes the outbox only after a confirmed save and tolerates a queue outage", async () => {
    const { rpc, service, row } = preferences();
    const dispatch = vi
      .spyOn(service, "dispatchPending")
      .mockRejectedValue(new Error("queue offline"));
    await service.updatePreferences({ goal: false }, principal);
    expect(dispatch).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({
      data: { preferences: { ...row, quiet_hours_enabled: false }, rescheduled: 2 },
      error: null,
    });
    await expect(
      service.updatePreferences({ quietHoursEnabled: false }, principal),
    ).resolves.toMatchObject({ quietHoursEnabled: false });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("rejects explicit nulls without updating or rescheduling", async () => {
    const { query, rpc, service } = preferences();
    const input = plainToInstance(UpdateNotificationPreferencesDto, { goal: null });
    await expect(service.updatePreferences(input, principal)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(query.update).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("treats a timezone rejected by the scheduler as invalid input", async () => {
    const { rpc, service } = preferences();
    rpc.mockResolvedValueOnce({ data: null, error: { code: "22023" } });
    await expect(service.updatePreferences({ timezone: "UTC" }, principal)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("forwards clock values and every changed switch without owner or metadata fields", async () => {
    const { rpc, service } = preferences();
    const input = plainToInstance(UpdateNotificationPreferencesDto, {
      quietHoursStart: "00:00",
      quietHoursEnd: "07:30",
      allowLiveDuringQuietHours: false,
      aiContext: false,
      kickoffReminder: false,
      lineup: true,
      newsBreaking: false,
      trendingNews: true,
      goal: true,
      redCard: false,
      yellowCard: false,
      substitution: true,
      halftimeFulltime: false,
      quietHoursEnabled: true,
      user_id: "other",
      timezone_is_manual: false,
    });
    await expect(service.updatePreferences(input, principal)).resolves.toMatchObject({
      quietHoursStart: "00:00",
      newsBreaking: false,
      trendingNews: true,
    });
    expect(rpc).toHaveBeenCalledWith("update_my_notification_preferences", {
      p_patch: {
        quiet_hours_start: "00:00",
        quiet_hours_end: "07:30",
        allow_live_during_quiet_hours: false,
        ai_context: false,
        kickoff_reminder: false,
        lineup: true,
        news_breaking: false,
        trending_news: true,
        goal: true,
        red_card: false,
        yellow_card: false,
        substitution: true,
        halftime_fulltime: false,
        quiet_hours_enabled: true,
      },
    });
  });

  it("returns unchanged preferences without scheduling work for an empty body", async () => {
    const { query, rpc, service } = preferences();
    await expect(
      service.updatePreferences(new UpdateNotificationPreferencesDto(), principal),
    ).resolves.toMatchObject({ goal: true, timezone: "UTC" });
    expect(query.update).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("NotificationsService outbox", () => {
  function scheduleSetup() {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const publish = vi.fn().mockResolvedValue({ messageId: "queued" });
    const service = new NotificationsService(
      {} as never,
      { getClient: () => ({ rpc }) } as never,
      {} as never,
      { publish } as never,
    );
    return { service, rpc, publish };
  }

  it("schedules one fixture-wide reminder based on kickoff, including across midnight", async () => {
    const now = Date.parse("2026-12-30T12:34:30Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const { service, rpc, publish } = scheduleSetup();
      rpc.mockResolvedValueOnce({
        data: [
          {
            fixture_id: 42,
            starts_at: new Date(now + 26 * 3600000).toISOString(),
            state_code: "NS",
          },
        ],
        error: null,
      });
      await service.scheduleFollowReminder(42);
      expect(rpc).toHaveBeenCalledWith("notification_fixture_schedule", { p_fixture_id: 42 });
      expect(publish).toHaveBeenCalledWith(
        "notifications",
        expect.objectContaining({ fixtureId: 42, type: "fanout-fixture-notifications" }),
        expect.objectContaining({
          delaySeconds: 92700,
          retentionSeconds: expect.any(Number),
          idempotencyKey: expect.stringContaining("kickoff:42:"),
        }),
      );
      expect(publish.mock.calls[0]![2].retentionSeconds).toBeGreaterThan(92700);
      rpc.mockResolvedValueOnce({ data: [], error: null });
      await service.scheduleFollowReminder(42);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    [7200, 7200],
    [-1, 2],
  ])("wakes the dispatcher for deferred or remaining work in %s seconds", async (offset, delay) => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const { service, rpc, publish } = scheduleSetup();
      rpc.mockImplementation(async (name: string) => ({
        error: null,
        data:
          name === "next_notification_dispatch_at"
            ? new Date(now + offset * 1000).toISOString()
            : name === "get_pending_notification_outbox"
              ? []
              : true,
      }));
      await service.dispatchPending();
      expect(publish).toHaveBeenCalledWith(
        "notifications",
        expect.objectContaining({ type: "dispatch-notifications" }),
        expect.objectContaining({ delaySeconds: delay }),
      );
      await service.process(publish.mock.calls[0]![1]);
      expect(
        rpc.mock.calls.filter(([name]) => name === "get_pending_notification_outbox"),
      ).toHaveLength(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("publishes and acknowledges a generation-aware notification job", async () => {
    const publish = vi.fn().mockResolvedValue({ messageId: "queue-message" });
    const { rpc, service } = setup(publish);

    await expect(service.dispatchPending()).resolves.toEqual({
      attempted: 1,
      failed: 0,
      published: 1,
      skipped: false,
    });
    expect(publish).toHaveBeenCalledWith(
      "notifications",
      expect.objectContaining({ generationId: payload.generationId }),
      expect.objectContaining({ idempotencyKey: "notification:event:v1" }),
    );
    expect(rpc).toHaveBeenCalledWith(
      "mark_notification_outbox_published",
      expect.objectContaining({ p_message_id: "queue-message" }),
    );
  });

  it("records publish failure and keeps the outbox recoverable", async () => {
    const { rpc, service } = setup(vi.fn().mockRejectedValue(new Error("queue unavailable")));
    await expect(service.dispatchPending()).resolves.toMatchObject({ failed: 1, published: 0 });
    expect(rpc).toHaveBeenCalledWith(
      "record_notification_outbox_failure",
      expect.objectContaining({ p_error_message: "queue unavailable" }),
    );
  });

  it("queues high-confidence AI context for bounded fan-out", async () => {
    const publish = vi.fn().mockResolvedValue({ messageId: "queue-message" });
    const { service } = setup(publish);
    await service.stageAiContextNotifications(
      42,
      "0198b135-d9d0-7000-8000-000000000005",
      "เจ้าบ้านเริ่มกดดันหนักขึ้น",
      0.82,
    );
    expect(publish).toHaveBeenCalledWith(
      "notifications",
      expect.objectContaining({
        analysisId: "0198b135-d9d0-7000-8000-000000000005",
        type: "fanout-ai-context-notifications",
      }),
      expect.objectContaining({
        idempotencyKey: "notification-fanout:ai:0198b135-d9d0-7000-8000-000000000005",
      }),
    );
  });

  it("queues one idempotent notification fan-out per news article", async () => {
    const publish = vi.fn().mockResolvedValue({ messageId: "queue-message" });
    const { service } = setup(publish);
    await service.stageNewsNotifications("0198b135-d9d0-7000-8000-000000000006");
    expect(publish).toHaveBeenCalledWith(
      "notifications",
      expect.objectContaining({
        articleId: "0198b135-d9d0-7000-8000-000000000006",
        type: "fanout-news-notifications",
      }),
      expect.objectContaining({
        idempotencyKey: "notification-fanout:news:0198b135-d9d0-7000-8000-000000000006",
      }),
    );
  });

  it("protects the reconciliation Cron", async () => {
    const { service } = setup(vi.fn());
    await expect(service.runCron("Bearer wrong")).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("fans fixture notifications out in bounded, cursor-based batches", async () => {
    const users = Array.from({ length: 251 }, (_, index) => ({
      user_id: `0198b135-d9d0-7000-8000-${String(index + 1).padStart(12, "0")}`,
    }));
    const queryResult = { data: users, error: null };
    const query = {
      eq: vi.fn(() => query),
      gt: vi.fn(() => query),
      limit: vi.fn(() => query),
      order: vi.fn(() => query),
      select: vi.fn(() => query),
      then: (resolve: (value: typeof queryResult) => unknown) =>
        Promise.resolve(queryResult).then(resolve),
    };
    const rpc = vi.fn(async (name: string) => {
      if (name === "try_acquire_cron_lock") return { data: false, error: null };
      return { data: 0, error: null };
    });
    const publish = vi.fn().mockResolvedValue({ messageId: "next-batch" });
    const supabase = {
      getClient: () => ({ from: vi.fn(() => query), rpc }),
    } as unknown as SupabaseAdminService;
    const config = { get: vi.fn() };
    const service = new NotificationsService(
      config as never,
      supabase,
      {
        getClient: () => ({ from: vi.fn(() => query), rpc }),
      } as unknown as SupabaseUserService,
      {
        publish,
      } as unknown as VercelQueuePublisher,
    );

    await service.process({
      correlationId: "0198b135-d9d0-7000-8000-000000000010",
      fanoutId: "0198b135-d9d0-7000-8000-000000000011",
      fixtureId: 42,
      requestedAt: "2026-08-16T04:00:00.000Z",
      schemaVersion: 1,
      type: "fanout-fixture-notifications",
    });

    expect(rpc).toHaveBeenCalledWith("stage_fixture_notifications", {
      p_fixture_id: 42,
      p_user_ids: users.slice(0, 250).map((row) => row.user_id),
    });
    expect(publish).toHaveBeenCalledWith(
      "notifications",
      expect.objectContaining({ afterUserId: users[249]?.user_id, fanoutId: expect.any(String) }),
      expect.objectContaining({
        idempotencyKey: `notification-fanout:0198b135-d9d0-7000-8000-000000000011:${users[249]?.user_id}`,
      }),
    );
  });

  function deliverySetup(accessToken = "expo-access-token") {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const updateNotification = vi.fn(() => notificationUpdate);
    const existing = {
      eq: vi.fn(() => existing),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const preferenceRead = vi.fn().mockResolvedValue({ data: { goal: true }, error: null });
    const notificationUpdate = {
      eq: vi.fn(() => notificationUpdate),
      then: (resolve: (value: { error: null }) => unknown) =>
        Promise.resolve({ error: null }).then(resolve),
    };
    const from = vi.fn((table: string) => {
      if (table === "notification_preferences") {
        const preference = {
          eq: vi.fn(() => preference),
          maybeSingle: preferenceRead,
          select: vi.fn(() => preference),
        };
        return preference;
      }
      if (table === "match_follows") {
        const follow = {
          eq: vi.fn(() => follow),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { fixture_id: 42, notifications_enabled: true },
            error: null,
          }),
          select: vi.fn(() => follow),
        };
        return follow;
      }
      if (table === "push_devices") {
        const devices = {
          eq: vi.fn(() => devices),
          is: vi.fn(() => devices),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                expo_push_token: "ExpoPushToken[invalid]",
                id: "device-invalid",
                platform: "android",
                last_seen_at: "2026-12-20T10:00:00Z",
              },
              {
                expo_push_token: "ExpoPushToken[valid]",
                id: "device-valid",
                platform: "ios",
                last_seen_at: "2026-12-20T10:01:00Z",
              },
            ],
            error: null,
          }),
          order: vi.fn(() => devices),
          select: vi.fn(() => devices),
        };
        return devices;
      }
      if (table === "notification_deliveries") {
        return { upsert, select: () => existing };
      }
      return { update: updateNotification };
    });
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          body: "Goal",
          category: "goal",
          data: { fixtureId: 42 },
          fixture_id: 42,
          title: "GOAL",
          user_id: "0198b135-d9d0-7000-8000-000000000099",
        },
      ],
      error: null,
    });
    const config = {
      get: (key: string) =>
        ({
          EXPO_PUSH_ACCESS_TOKEN: accessToken,
          EXPO_PUSH_BASE_URL: "https://exp.host/--/api/v2",
          EXPO_PUSH_TIMEOUT_MS: 5_000,
        })[key],
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              details: { error: "DeviceNotRegistered" },
              message: "Device not registered",
              status: "error",
            },
            { id: "expo-ticket-ok", status: "ok" },
          ],
        }),
        { status: 200 },
      ),
    );
    const publish = vi.fn().mockResolvedValue({ messageId: "check" });
    const service = new NotificationsService(
      config as never,
      { getClient: () => ({ from, rpc }) } as unknown as SupabaseAdminService,
      { getClient: () => ({ from, rpc }) } as unknown as SupabaseUserService,
      { publish } as unknown as VercelQueuePublisher,
    );

    return {
      service,
      upsert,
      fetchMock,
      publish,
      updateNotification,
      preferenceRead,
      existing,
      rpc,
    };
  }

  it("keeps new alerts in the inbox without retrying an unconfigured Expo sender", async () => {
    const { service, fetchMock, updateNotification, publish, upsert } = deliverySetup("");
    try {
      await service.process(payload);
      expect(updateNotification).toHaveBeenCalledExactlyOnceWith({
        status: "suppressed",
        error_code: "PUSH_NOT_CONFIGURED",
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each([true, false, "offline"] as const)(
    "rechecks a delayed news alert before Expo delivery (%s)",
    async (eligible) => {
      const { service, rpc, fetchMock, preferenceRead, updateNotification } = deliverySetup();
      try {
        const data = { articleId: payload.correlationId, language: "en" };
        rpc
          .mockResolvedValueOnce({
            data: [
              {
                category: "trending_news",
                user_id: payload.generationId,
                fixture_id: null,
                data,
                title: "Trending football news",
                body: "Headline",
              },
            ],
            error: null,
          })
          .mockResolvedValueOnce(
            eligible === "offline"
              ? { error: { code: "57014" }, data: null }
              : { error: null, data: eligible },
          );
        preferenceRead.mockResolvedValueOnce({
          data: { trending_news: true, news_breaking: false },
          error: null,
        });
        if (eligible === "offline")
          await expect(service.process(payload)).rejects.toMatchObject({ status: 503 });
        else await service.process(payload);
        expect(rpc).toHaveBeenCalledWith("can_deliver_news_notification", {
          p_notification_id: payload.notificationId,
          p_generation_id: payload.generationId,
        });
        if (eligible === true) {
          const messages = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
          expect(messages[0].data).toEqual({
            ...data,
            notificationId: payload.notificationId,
            category: "trending_news",
          });
        } else {
          expect(fetchMock).not.toHaveBeenCalled();
          expect(updateNotification).toHaveBeenCalledWith(
            expect.objectContaining({ status: eligible === "offline" ? "failed" : "suppressed" }),
          );
        }
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  it("binds ticket decisions to the exact registration and sends Android's channel only on Android", async () => {
    const { service, upsert, fetchMock, publish } = deliverySetup();
    await service.process(payload);
    expect(upsert.mock.calls[0]?.[0]).toMatchObject([
      {
        device_id: "device-invalid",
        device_last_seen_at: "2026-12-20T10:00:00Z",
        error_code: "DeviceNotRegistered",
      },
      {
        device_id: "device-valid",
        device_last_seen_at: "2026-12-20T10:01:00Z",
        expo_ticket_id: "expo-ticket-ok",
        receipt_status: null,
        receipt_checked_at: null,
      },
    ]);
    const messages = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
    expect(messages[0].channelId).toBe("match-updates");
    expect(messages[1]).not.toHaveProperty("channelId");
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))[0].data).toMatchObject({
      category: "goal",
      fixtureId: 42,
      notificationId: payload.notificationId,
    });
    expect(publish).toHaveBeenCalledWith(
      "notifications",
      expect.objectContaining({ type: "check-push-receipts", receiptIds: ["expo-ticket-ok"] }),
      expect.objectContaining({ delaySeconds: 900 }),
    );
    fetchMock.mockRestore();
  });

  it("releases a claimed notification for retry when the preferences query fails", async () => {
    const { service, preferenceRead, updateNotification, fetchMock } = deliverySetup();
    preferenceRead.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    try {
      await expect(service.process(payload)).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(updateNotification).toHaveBeenCalledWith(
        expect.objectContaining({ status: "failed" }),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("repairs the parent after a lost acknowledgement without sending an accepted push twice", async () => {
    const { service, existing, updateNotification, fetchMock, publish } = deliverySetup();
    existing.limit.mockResolvedValueOnce({
      data: [{ ticket_status: "ok", expo_ticket_id: "accepted", receipt_checked_at: null }],
      error: null,
    });
    try {
      await service.process(payload);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(updateNotification).toHaveBeenCalledWith(expect.objectContaining({ status: "sent" }));
      expect(publish).toHaveBeenCalledWith(
        "notifications",
        expect.objectContaining({ receiptIds: ["accepted"] }),
        expect.anything(),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("does not suppress a permanent Expo rejection as if the device never existed", async () => {
    const { service, existing, fetchMock, updateNotification } = deliverySetup();
    existing.limit.mockResolvedValueOnce({
      data: [
        { device_id: "device-invalid", ticket_status: "error", error_code: "DeviceNotRegistered" },
      ],
      error: null,
    });
    try {
      await service.process(payload);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(updateNotification).toHaveBeenCalledWith({
        status: "failed",
        error_code: "EXPO_REJECTED",
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("reconciles pending tickets from the last day in at most 100 per queue job", async () => {
    const data = Array.from({ length: 205 }, (_, i) => ({ expo_ticket_id: "ticket-" + i }));
    const query = {
      select: vi.fn(() => query),
      not: vi.fn(() => query),
      eq: vi.fn(() => query),
      is: vi.fn(() => query),
      gte: vi.fn(() => query),
      lte: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn().mockResolvedValue({ data, error: null }),
    };
    const rpc = vi.fn(async (name: string) => ({
      data:
        name === "try_acquire_cron_lock"
          ? true
          : name === "next_notification_dispatch_at"
            ? null
            : [],
      error: null,
    }));
    const publish = vi.fn().mockResolvedValue({ messageId: "ok" });
    const service = new NotificationsService(
      { get: () => "test" } as never,
      { getClient: () => ({ rpc, from: () => query }) } as never,
      {} as never,
      { publish } as never,
    );
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T12:00:00Z"));
    try {
      expect(await service.runCron("Bearer test")).toMatchObject({ receiptsQueued: 205 });
      expect(query.gte).toHaveBeenCalledWith("created_at", "2026-12-30T12:00:00.000Z");
      expect(query.lte).toHaveBeenCalledWith("created_at", "2026-12-31T11:45:00.000Z");
      expect(publish.mock.calls.map(([, job]) => job.receiptIds.length)).toEqual([100, 100, 5]);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps a lost claim on the queue until the active lease ends", async () => {
    const maybeSingle = vi
      .fn()
      .mockResolvedValueOnce({ data: { status: "sending" }, error: null })
      .mockResolvedValueOnce({ data: { status: "sent" }, error: null });
    const row = { select: vi.fn(() => row), eq: vi.fn(() => row), maybeSingle };
    const client = { from: () => row, rpc: vi.fn().mockResolvedValue({ data: [], error: null }) };
    const service = new NotificationsService(
      {} as never,
      { getClient: () => client } as never,
      {} as never,
      {} as never,
    );
    await expect(service.process(payload)).rejects.toThrow(/in progress/);
    expect(row.eq).toHaveBeenCalledWith("generation_id", payload.generationId);
    await expect(service.process(payload)).resolves.toBeUndefined();
  });

  it.each(["MISSING_TICKET", "MessageRateExceeded"])(
    "retries only the unaccepted device after %s",
    async (code) => {
      const { service, existing, fetchMock, publish, upsert, updateNotification } = deliverySetup();
      fetchMock
        .mockResolvedValueOnce(
          Response.json({
            data: [
              { id: "first-ticket", status: "ok" },
              ...(code === "MISSING_TICKET"
                ? []
                : [{ status: "error", message: "slow down", details: { error: code } }]),
            ],
          }),
        )
        .mockResolvedValueOnce(Response.json({ data: [{ id: "second-ticket", status: "ok" }] }));
      try {
        await expect(service.process(payload)).rejects.toThrow(/retry/);
        expect(publish).toHaveBeenCalledWith(
          "notifications",
          expect.objectContaining({ receiptIds: ["first-ticket"] }),
          expect.anything(),
        );
        existing.limit.mockResolvedValueOnce({ data: upsert.mock.calls[0]?.[0], error: null });
        await service.process(payload);
        const messages = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
        expect(messages).toHaveLength(1);
        expect(messages[0].to).toBe("ExpoPushToken[valid]");
        expect(updateNotification).toHaveBeenLastCalledWith(
          expect.objectContaining({ status: "sent" }),
        );
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  it("saves only requested receipts, then retries only those still pending", async () => {
    const pending = vi
      .fn()
      .mockResolvedValueOnce({
        data: [{ expo_ticket_id: "invalid" }, { expo_ticket_id: "late" }],
        error: null,
      })
      .mockResolvedValueOnce({ data: [{ expo_ticket_id: "late" }], error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    const read = {
      eq: vi.fn(() => read),
      is: vi.fn(() => read),
      gte: vi.fn(() => read),
      in: pending,
    };
    const write = { eq: vi.fn(() => write), is: vi.fn().mockResolvedValue({ error: null }) };
    const update = vi.fn(() => write);
    const from = vi.fn(() => ({ select: () => read, update }));
    const config = {
      get: (key: string) =>
        ({
          EXPO_PUSH_ACCESS_TOKEN: "expo-access-token",
          EXPO_PUSH_BASE_URL: "https://exp.host/--/api/v2",
          EXPO_PUSH_TIMEOUT_MS: 5000,
        })[key],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          data: {
            invalid: {
              details: { error: "DeviceNotRegistered" },
              message: "Device not registered",
              status: "error",
            },
            unexpected: { status: "ok" },
          },
        }),
      )
      .mockResolvedValueOnce(Response.json({ data: { late: { status: "ok" } } }));
    const service = new NotificationsService(
      config as never,
      { getClient: () => ({ from }) } as never,
      {} as never,
      {} as never,
    );
    const job = {
      correlationId: "0198b135-d9d0-7000-8000-000000000020",
      receiptIds: ["invalid", "late"],
      requestedAt: new Date().toISOString(),
      schemaVersion: 1 as const,
      type: "check-push-receipts" as const,
    };
    try {
      await expect(service.process(job)).rejects.toThrow(/pending/i);
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ receipt_status: "error", error_code: "DeviceNotRegistered" }),
      );
      expect(write.eq).toHaveBeenCalledWith("expo_ticket_id", "invalid");
      expect(write.is).toHaveBeenCalledWith("receipt_checked_at", null);
      await service.process(job);
      await service.process(job);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ ids: ["late"] });
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ receipt_status: "ok" }));
      expect(read.gte).toHaveBeenCalledWith("created_at", expect.any(String));
      expect(from.mock.calls.flat()).not.toContain("push_devices");
    } finally {
      fetchMock.mockRestore();
    }
  });
});
