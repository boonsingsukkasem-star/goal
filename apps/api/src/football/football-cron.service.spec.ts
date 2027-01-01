import { UnauthorizedException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { Environment } from "../config/environment";
import type { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";
import { FootballCronService } from "./football-cron.service";

const authorization = "Bearer cron-secret-long-enough";

function setup(acquired = true) {
  const config = {
    get: vi.fn((key: keyof Environment) =>
      key === "CRON_SECRET" ? "cron-secret-long-enough" : undefined,
    ),
  } as unknown as ConfigService<Environment, true>;
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: acquired, error: null })
    .mockResolvedValueOnce({ data: true, error: null });
  const admin = {
    getClient: () => ({ rpc }) as unknown as SupabaseClient,
  } as SupabaseAdminService;
  const queue = {
    publish: vi.fn().mockResolvedValue({ messageId: "queue-message" }),
  } as unknown as VercelQueuePublisher;
  return { queue, rpc, service: new FootballCronService(config, queue, admin) };
}

describe("FootballCronService", () => {
  it("fills only claimed dates on first-page reads when global timestamps are fresh", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const { service, queue, rpc } = setup();
    rpc.mockReset().mockResolvedValue({ data: ["2026-12-25"], error: null });
    const now = new Date().toISOString();
    const feed = {
      plan: "free" as const,
      refreshSeconds: 3600,
      calendarFrom: null,
      calendarTo: null,
      calendarUpdatedAt: now,
      liveUpdatedAt: now,
      issueCode: null,
      missingCalendarDates: ["2026-12-24", "2026-12-25"],
    };
    await service.refreshFeedIfDue({ order: "desc" }, feed);
    await service.refreshFeedIfDue({ cursor: "next" }, feed);
    await service.refreshFeedIfDue({ liveOnly: true }, feed);
    await service.refreshFeedIfDue({}, { ...feed, issueCode: "quota" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("claim_football_calendar_days", {
      p_candidates: ["2026-12-25", "2026-12-24"],
      p_limit: 2,
    });
    expect(queue.publish).toHaveBeenCalledTimes(1);
    expect(queue.publish).toHaveBeenCalledWith(
      "football-sync",
      expect.objectContaining({ type: "sync-fixture-page", date: "2026-12-25", page: 1 }),
      expect.objectContaining({
        idempotencyKey: expect.stringContaining("api-football:calendar:2026-12-25:"),
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it.each(["quota", "daily_quota", null])(
    "allows a new UTC budget to recover after a late refresh with %s",
    async (issueCode) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-31T23:58:00Z"));
      vi.stubEnv("VERCEL_ENV", "production");
      const { service, queue, rpc } = setup();
      await service.refreshFeedIfDue(
        { liveOnly: true },
        {
          plan: "free",
          refreshSeconds: 3600,
          calendarFrom: null,
          calendarTo: null,
          liveUpdatedAt: null,
          calendarUpdatedAt: null,
          issueCode,
        },
      );
      expect(rpc).toHaveBeenCalledWith(
        "try_acquire_cron_lock",
        expect.objectContaining({ p_lock_key: "football:refresh:live", p_ttl_seconds: 120 }),
      );
      if (issueCode) expect(queue.publish).toHaveBeenCalledTimes(1);
    },
  );
  it("rechecks yesterday's daily limit after rollover even if a partial scan saved scores just before midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T00:02:00Z"));
    vi.stubEnv("VERCEL_ENV", "production");
    const { service, queue } = setup();
    await service.refreshFeedIfDue(
      { liveOnly: true },
      {
        plan: "free",
        refreshSeconds: 3600,
        calendarFrom: null,
        calendarTo: null,
        liveUpdatedAt: "2026-12-31T23:46:00Z",
        calendarUpdatedAt: null,
        issueCode: "daily_quota",
      },
    );
    expect(queue.publish).toHaveBeenCalledExactlyOnceWith(
      "football-sync",
      expect.objectContaining({ type: "sync-live-updates" }),
      expect.anything(),
    );
  });
  it("allows a new queue message after a delayed provider reset without repeating a fresh scan", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VERCEL_ENV", "production");
    const { service, rpc, queue } = setup();
    const feed = {
      plan: "free" as const,
      refreshSeconds: 3600,
      calendarFrom: null,
      calendarTo: null,
      liveUpdatedAt: "2026-12-31T21:21:26Z",
      calendarUpdatedAt: "2026-12-31T19:00:00Z",
      issueCode: "daily_quota",
    };
    for (const time of ["00:00:08", "00:05:09"]) {
      vi.setSystemTime(new Date("2027-01-01T" + time + "Z"));
      await service.refreshFeedIfDue({ liveOnly: true }, feed);
    }
    expect(rpc).toHaveBeenCalledWith(
      "try_acquire_cron_lock",
      expect.objectContaining({ p_ttl_seconds: 300 }),
    );
    const keys = vi.mocked(queue.publish).mock.calls.map((call) => call[2]?.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
    vi.setSystemTime(new Date("2027-01-01T00:11:00Z"));
    await service.refreshFeedIfDue(
      { liveOnly: true },
      { ...feed, issueCode: null, liveUpdatedAt: "2027-01-01T00:05:12Z" },
    );
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("publishes only stale first-page refreshes on production, with a shared cooldown", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const { service, queue, rpc } = setup();
    const now = new Date().toISOString();
    const feed = {
      plan: "paid" as const,
      refreshSeconds: 60,
      calendarFrom: null,
      calendarTo: null,
      calendarUpdatedAt: now,
      liveUpdatedAt: now,
      issueCode: null,
    };
    await service.refreshFeedIfDue({}, feed);
    await service.refreshFeedIfDue({ cursor: "another" }, null);
    expect(rpc).not.toHaveBeenCalled();
    await service.refreshFeedIfDue({ liveOnly: true }, { ...feed, liveUpdatedAt: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "try_acquire_cron_lock",
      expect.objectContaining({ p_ttl_seconds: 60 }),
    );
    expect(queue.publish).toHaveBeenCalledWith(
      "football-sync",
      expect.objectContaining({ type: "sync-live-updates" }),
      expect.any(Object),
    );
  });

  it("backs off when provider access fails and keeps cached results readable on queue errors", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const { service, queue, rpc } = setup();
    vi.mocked(queue.publish).mockRejectedValueOnce(new Error("queue unavailable"));
    await expect(
      service.refreshFeedIfDue(
        {},
        {
          plan: "paid",
          refreshSeconds: 60,
          calendarFrom: null,
          calendarTo: null,
          calendarUpdatedAt: null,
          liveUpdatedAt: null,
          issueCode: "plan",
        },
      ),
    ).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledWith(
      "try_acquire_cron_lock",
      expect.objectContaining({ p_ttl_seconds: 3600 }),
    );
    expect(queue.publish).toHaveBeenCalledTimes(1);
  });

  it("starts a bounded calendar refresh for missing data and never schedules in local development", async () => {
    const { service, queue, rpc } = setup();
    vi.stubEnv("VERCEL_ENV", "");
    await service.refreshFeedIfDue({}, null);
    expect(rpc).not.toHaveBeenCalled();
    vi.stubEnv("VERCEL_ENV", "production");
    await service.refreshFeedIfDue({}, null);
    expect(queue.publish).toHaveBeenCalledWith(
      "football-sync",
      expect.objectContaining({ type: "sync-fixture-window" }),
      expect.any(Object),
    );
    expect(queue.publish).toHaveBeenCalledTimes(2);
  });

  it("rejects requests before touching the lease or queue", async () => {
    const { queue, rpc, service } = setup();
    await expect(service.enqueueLiveSync("Bearer wrong-secret-value")).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(rpc).not.toHaveBeenCalled();
    expect(queue.publish).not.toHaveBeenCalled();
  });

  it("holds a database lease while publishing a live watchdog job", async () => {
    const { queue, rpc, service } = setup();
    await expect(service.enqueueLiveSync(authorization)).resolves.toEqual({
      enqueued: true,
      messageId: "queue-message",
    });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "try_acquire_cron_lock",
      "release_cron_lock",
    ]);
    expect(queue.publish).toHaveBeenCalledTimes(1);
  });

  it("skips an overlapping Cron invocation without publishing", async () => {
    const { queue, rpc, service } = setup(false);
    await expect(service.enqueueLiveSync(authorization)).resolves.toEqual({
      enqueued: false,
      messageId: null,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(queue.publish).not.toHaveBeenCalled();
  });

  it("releases the lease when queue publishing fails", async () => {
    const { queue, rpc, service } = setup();
    vi.mocked(queue.publish).mockRejectedValueOnce(new Error("queue unavailable"));
    await expect(service.enqueueLiveSync(authorization)).rejects.toThrow("queue unavailable");
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "try_acquire_cron_lock",
      "release_cron_lock",
    ]);
  });
});
