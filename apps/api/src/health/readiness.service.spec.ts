import { ServiceUnavailableException } from "@nestjs/common";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import { ReadinessService } from "./readiness.service";

function freshnessQuery(data: unknown, error: unknown = null) {
  const query = {
    eq: vi.fn(() => query),
    gte: vi.fn(() => query),
    lte: vi.fn(() => query),
    limit: vi.fn().mockResolvedValue({ data, error }),
    order: vi.fn(() => query),
    select: vi.fn(() => query),
  };
  return query;
}

describe("ReadinessService", () => {
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1_000).toISOString();
  function setup({
    live = true,
    observed = ago(61),
    feed = null,
    failure,
  }: {
    live?: boolean;
    observed?: string | null;
    feed?: { plan: string; refresh_seconds: number; live_updated_at: string | null } | null;
    failure?: "profiles" | "football_fixtures" | "football_feed_status";
  } = {}) {
    const error = (table: string) => (failure === table ? { code: "57014" } : null);
    const profiles = { select: vi.fn().mockResolvedValue({ error: error("profiles") }) };
    const fixtures = freshnessQuery(
      live ? [{ provider_last_processed_at: observed }] : [],
      error("football_fixtures"),
    );
    const status = {
      select: vi.fn(() => status),
      eq: vi.fn(() => status),
      maybeSingle: vi.fn().mockResolvedValue({ data: feed, error: error("football_feed_status") }),
    };
    const tables = { profiles, football_fixtures: fixtures, football_feed_status: status };
    const from = vi.fn((table: keyof typeof tables) => tables[table]);
    const admin = {
      getClient: () => ({ from }) as unknown as SupabaseClient,
      isConfigured: true,
    } as SupabaseAdminService;
    return { reader: new ReadinessService(admin), fixtures, from };
  }

  it("keeps the 60-second freshness check when no feed poll has been recorded", async () => {
    const { reader } = setup();
    await expect(reader.assertReady()).rejects.toThrow("Live football data is stale");
    await expect(setup({ observed: ago(10) }).reader.assertReady()).resolves.toBeUndefined();
    await expect(setup({ observed: null }).reader.assertReady()).rejects.toThrow(
      "Live football data is stale",
    );
  });

  it("accepts an hourly Free poll even when an old fixture row has not changed", async () => {
    const { reader } = setup({
      observed: ago(7_200),
      feed: { plan: "free", refresh_seconds: 3_600, live_updated_at: ago(3_500) },
    });
    await expect(reader.assertReady()).resolves.toBeUndefined();
  });

  it("allows a Free scan to finish just after the hourly lease expires", async () => {
    const { reader } = setup({
      feed: { plan: "free", refresh_seconds: 3_600, live_updated_at: ago(3_630) },
    });
    await expect(reader.assertReady()).resolves.toBeUndefined();
  });

  it.each([
    ["free", 3_600, 3_700],
    ["paid", 60, 61],
    ["paid", 300, 301],
  ] as const)(
    "detects a missed %s feed poll at a %i-second cadence despite an updated match",
    async (plan, refresh_seconds, age) => {
      const { reader } = setup({
        observed: ago(1),
        feed: { plan, refresh_seconds, live_updated_at: ago(age) },
      });
      await expect(reader.assertReady()).rejects.toThrow("Live football data is stale");
    },
  );

  it("uses the last successful paid live scan even when no fixture changed", async () => {
    const { reader } = setup({
      observed: ago(600),
      feed: { plan: "paid", refresh_seconds: 60, live_updated_at: ago(5) },
    });
    await expect(reader.assertReady()).resolves.toBeUndefined();
  });

  it("allows traffic when there is no active match to keep fresh", async () => {
    const { reader, fixtures, from } = setup({ live: false });
    await expect(reader.assertReady()).resolves.toBeUndefined();
    expect(fixtures.gte).toHaveBeenCalledWith("starts_at", expect.any(String));
    expect(fixtures.lte).toHaveBeenCalledWith("starts_at", expect.any(String));
    expect(from).not.toHaveBeenCalledWith("football_feed_status");
  });

  it.each(["profiles", "football_fixtures", "football_feed_status"] as const)(
    "returns 503 when the %s query fails",
    async (failure) => {
      const { reader } = setup({ observed: ago(1), failure });
      await expect(reader.assertReady()).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );
});
