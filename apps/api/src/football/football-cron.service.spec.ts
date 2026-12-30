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
  afterEach(() => {
    vi.unstubAllEnvs();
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
