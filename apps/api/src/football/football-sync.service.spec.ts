import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiFootballRequestError } from "./provider/api-football.service";
import { FootballSyncService } from "./football-sync.service";
import fixture from "./provider/__fixtures__/finished-match.json";
import { apiFootballFixtureSchema } from "./provider/api-football.schemas";
function setup() {
  const rpc = vi.fn().mockResolvedValue({ data: 77, error: null });
  const q: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const key of [
    "select",
    "eq",
    "not",
    "gte",
    "lte",
    "or",
    "order",
    "limit",
    "upsert",
    "update",
    "single",
    "maybeSingle",
  ])
    q[key] = vi.fn(() => q);
  q.then = vi.fn((resolve: (value: unknown) => unknown) =>
    resolve({ data: [{ api_football_id: 1636285 }], error: null }),
  );
  const follows = {
    eq: vi.fn(() => follows),
    in: vi.fn((_column: string, _ids: number[]) => follows),
    limit: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
  const client = { rpc, from: vi.fn(() => q) };
  q.select!.mockImplementation((columns: string) =>
    columns.includes("match_follows") ? follows : q,
  );
  const notifications = { stageFixtureNotifications: vi.fn().mockResolvedValue(undefined) };
  const provider = {
    subscription: vi.fn().mockResolvedValue({ free: false }),
    getInplayLivescores: vi.fn().mockResolvedValue([]),
    getFixture: vi.fn().mockResolvedValue(fixture),
    getFixtureDetails: vi.fn().mockResolvedValue([]),
    getFixturesPage: vi.fn(),
    getStandings: vi.fn().mockResolvedValue([]),
  };
  const config = {
    get: vi.fn((key: string): unknown => (key === "FOOTBALL_DETAIL_BATCH_SIZE" ? 20 : [])),
  };
  const football = { getFixture: vi.fn().mockResolvedValue({ id: 77, league: { id: 500 } }) };
  const aiOutbox = { dispatchPending: vi.fn() };
  const service = new FootballSyncService(
    provider as never,
    { getClient: () => client } as never,
    {} as never,
    config as never,
    football as never,
    aiOutbox as never,
    notifications as never,
  );
  return { service, provider, rpc, q, config, follows, notifications };
}
function match(id: number, code: string, minutesSinceKickoff: number) {
  const raw = apiFootballFixtureSchema.parse(fixture);
  raw.fixture.id = id;
  raw.fixture.date = new Date(Date.now() - minutesSinceKickoff * 60_000).toISOString();
  raw.fixture.status.short = code;
  delete raw.statistics;
  return raw;
}

describe("followed fixture notifications", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("queries only followed live fixtures in batches of 100 and merges the detail shortlist", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const { service, provider, notifications, follows, q } = setup();
    const live = Array.from({ length: 101 }, (_, i) => match(1000 + i, "1H", 23));
    provider.getInplayLivescores.mockResolvedValue(live);
    provider.getFixtureDetails.mockResolvedValue([live[0], match(1111, "FT", 117)]);
    follows.limit
      .mockResolvedValueOnce({ data: [{ id: 701 }], error: null })
      .mockResolvedValueOnce({ data: [{ id: 702 }], error: null });
    await service.syncLive(true);
    expect(follows.in.mock.calls.map(([, ids]) => ids.length)).toEqual([100, 2]);
    expect(follows.in.mock.calls[1]?.[1]).toEqual([1100, 1111]);
    expect(q.select).toHaveBeenCalledWith(expect.stringContaining("match_follows!inner"));
    expect(follows.eq).toHaveBeenCalledWith("match_follows.notifications_enabled", true);
    expect(follows.limit).toHaveBeenCalledWith(1, { referencedTable: "match_follows" });
    expect(notifications.stageFixtureNotifications.mock.calls).toEqual([[701], [702]]);
    expect(provider.getInplayLivescores).toHaveBeenCalledTimes(1);
    expect(provider.getFixtureDetails).toHaveBeenCalledTimes(1);
  });

  it("stages recent lineups and half-time after on-demand detail refresh without automatic AI", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const { service, provider, notifications, follows, q } = setup();
    const lineup = match(11, "NS", -35);
    const half = match(22, "HT", 51);
    delete half.events;
    delete half.lineups;
    follows.limit.mockResolvedValue({ data: [{ id: 77 }], error: null });
    for (const raw of [lineup, half]) {
      q.maybeSingle!.mockResolvedValue({
        data: {
          api_football_id: raw.fixture.id,
          starts_at: raw.fixture.date,
          detail_checked_at: null,
          is_live: false,
          state_code: "NS",
        },
        error: null,
      });
      provider.getFixture.mockResolvedValue(raw);
      await service.refreshFixtureIfDue(77);
    }
    expect(notifications.stageFixtureNotifications.mock.calls).toEqual([[77], [77]]);
  });

  it("does not replay history, distant kickoffs, unannounced lineups or standalone development sync", async () => {
    const { service, provider, notifications, follows } = setup();
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const empty = match(14, "NS", -30);
    empty.lineups = [];
    await service.ingestFixture(match(12, "FT", 1440), true);
    await service.ingestFixture(match(13, "NS", -720), false);
    await service.ingestFixture(empty, false);
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("VERCEL", "");
    provider.getInplayLivescores.mockResolvedValue([match(15, "2H", 72)]);
    await service.syncLive(false);
    await service.ingestFixture(match(15, "HT", 50), false);
    expect(follows.in).not.toHaveBeenCalled();
    expect(notifications.stageFixtureNotifications).not.toHaveBeenCalled();
  });

  it("still stages the saved live scan when detail fetching fails", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const { service, provider, notifications, follows } = setup();
    provider.getInplayLivescores.mockResolvedValue([match(15, "2H", 72)]);
    provider.getFixtureDetails.mockRejectedValue(new Error("details unavailable"));
    follows.limit.mockResolvedValue({ data: [{ id: 89 }], error: null });
    await expect(service.syncLive(true)).rejects.toThrow("details unavailable");
    expect(notifications.stageFixtureNotifications).toHaveBeenCalledWith(89);
  });

  it("does not publish live matches without any enabled followers", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const { service, provider, notifications, follows } = setup();
    provider.getInplayLivescores.mockResolvedValue([match(25, "2H", 65)]);
    await service.syncLive(true);
    expect(follows.in).toHaveBeenCalledWith("api_football_id", [25]);
    expect(notifications.stageFixtureNotifications).not.toHaveBeenCalled();
  });

  it("keeps saved scores readable if looking up followers or publishing fails", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const { service, notifications, follows } = setup();
    follows.limit
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({ data: [{ id: 77 }], error: null });
    notifications.stageFixtureNotifications.mockRejectedValue(new Error("unavailable"));
    await expect(service.ingestFixture(match(31, "2H", 79), false)).resolves.toBe(77);
    await expect(service.ingestFixture(match(32, "2H", 79), false)).resolves.toBe(77);
    expect(notifications.stageFixtureNotifications).toHaveBeenCalledTimes(1);
  });
});

describe("API-Football synchronization", () => {
  it("repairs an old result with only event data and never repeatedly refreshes complete results", async () => {
    const { service, provider, q } = setup();
    const old = new Date(Date.now() - 7 * 86400_000);
    const row = {
      api_football_id: 1636285,
      starts_at: old.toISOString(),
      detail_checked_at: new Date(old.getTime() + 3 * 3600_000).toISOString(),
      is_live: false,
      state_code: "FT",
    };
    q.maybeSingle!.mockResolvedValueOnce({
      data: { ...row, data_status: { events: { state: "available" } } },
      error: null,
    }).mockResolvedValueOnce({
      data: { ...row, data_status: { statistics: { state: "empty" } } },
      error: null,
    });
    vi.spyOn(service, "ingestFixture").mockResolvedValue(77);
    await service.refreshFixtureIfDue(77);
    await service.refreshFixtureIfDue(77);
    expect(provider.subscription).toHaveBeenCalledTimes(1);
    expect(provider.getFixture).toHaveBeenCalledTimes(1);
    expect(provider.getFixture).toHaveBeenCalledWith(1636285);
  });

  it("probes standings when a season created by a fixture has no coverage metadata", async () => {
    const { service, provider, q } = setup();
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: {}, league: { api_football_id: 39 } },
      error: null,
    });
    await service.syncStandings(500);
    expect(provider.getStandings).toHaveBeenCalledWith(39, 2026);
  });

  it("does not request standings if the provider explicitly declares no coverage", async () => {
    const { service, provider, q } = setup();
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: { standings: false }, league: { api_football_id: 39 } },
      error: null,
    });
    await service.syncStandings(500);
    expect(provider.getStandings).not.toHaveBeenCalled();
    expect(q.update).toHaveBeenCalledWith(
      expect.objectContaining({ standings_status: "unsupported" }),
    );
  });
  it("avoids even a subscription probe for unavailable seasons or a completed cached season", async () => {
    const { service, provider, q, rpc } = setup();
    provider.subscription.mockRejectedValue(new ApiFootballRequestError("access", 403));
    for (const season of [
      null,
      { id: 500, coverage: { standings: false }, standings_status: "pending" },
      {
        id: 500,
        is_current: false,
        ends_on: "2025-05-31",
        standings_status: "available",
        standings_checked_at: "2025-06-02T01:00:00Z",
      },
    ]) {
      q.maybeSingle!.mockResolvedValueOnce({ data: season, error: null });
      await expect(service.refreshStandingsIfDue(8, 500)).resolves.toBeUndefined();
    }
    expect(q.eq).toHaveBeenCalledWith("league_id", 8);
    expect(q.eq).toHaveBeenCalledWith("id", 500);
    expect(provider.subscription).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requests only the selected season by its stored provider year", async () => {
    const { service, provider, q, rpc } = setup();
    q.maybeSingle!.mockResolvedValue({
      data: { id: 500, standings_status: "pending" },
      error: null,
    });
    q.single!.mockResolvedValue({
      data: { year: 2025, coverage: { standings: true }, league: { api_football_id: 39 } },
      error: null,
    });
    const tables = [[{ team: { id: 40, name: "Liverpool" }, rank: 1, points: 0, group: "A" }]];
    provider.getStandings.mockResolvedValue([
      { league: { id: 39, season: 2025, standings: tables } },
    ]);
    await service.refreshStandingsIfDue(8, 500);
    expect(provider.getStandings.mock.calls).toEqual([[39, 2025]]);
    expect(rpc).toHaveBeenCalledWith("ingest_api_football_standings", {
      p_season_id: 500,
      payload: tables,
    });
  });

  it.each([
    { id: 40, season: 2026, standings: [] },
    { id: 39, season: 2025, standings: [] },
    { id: 39, season: 2026, standings: [null] },
  ])("rejects inconsistent standings before replacing the stored table", async (league) => {
    const { service, provider, q, rpc } = setup();
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: { standings: true }, league: { api_football_id: 39 } },
      error: null,
    });
    provider.getStandings.mockResolvedValue([{ league }]);
    await expect(service.syncStandings(500)).rejects.toBeInstanceOf(ApiFootballRequestError);
    expect(rpc).not.toHaveBeenCalledWith("ingest_api_football_standings", expect.anything());
    expect(q.update).toHaveBeenCalledWith(expect.objectContaining({ standings_status: "error" }));
  });
  it("reports plan denial on the status probe without erasing stored standings", async () => {
    const { service, provider, q } = setup();
    q.maybeSingle!.mockResolvedValue({
      data: { id: 500, standings_status: "available" },
      error: null,
    });
    provider.subscription.mockRejectedValue(new ApiFootballRequestError("access", 403));
    await expect(service.refreshStandingsIfDue(8)).resolves.toBe("plan_limited");
    expect(q.update).not.toHaveBeenCalled();
  });

  it("rechecks plan-limited standings on paid upgrade instead of waiting a day or the Free lease", async () => {
    const { service, provider, q, rpc } = setup();
    q.maybeSingle!.mockResolvedValue({
      data: {
        id: 500,
        standings_status: "plan_limited",
        standings_checked_at: new Date().toISOString(),
      },
      error: null,
    });
    q.single!.mockResolvedValue({
      data: {
        year: 2026,
        coverage: { standings: true },
        league: { api_football_id: 39 },
      },
      error: null,
    });
    await service.refreshStandingsIfDue(500);
    expect(provider.getStandings).toHaveBeenCalledWith(39, 2026);
    expect(rpc).toHaveBeenCalledWith(
      "try_acquire_cron_lock",
      expect.objectContaining({
        p_lock_key: "api-football:standings:500:paid-retry",
        p_ttl_seconds: 900,
      }),
    );
  });
  it("passes internal league IDs to the AI reservation after checking upstream eligibility", async () => {
    const { service, rpc, q, config } = setup();
    config.get.mockImplementation((key) =>
      key === "AI_AUTO_LEAGUE_IDS" ? [fixture.league.id] : 10,
    );
    q.maybeSingle!.mockResolvedValue({
      data: { provider_last_processed_at: "2026-09-18T00:00:00Z" },
      error: null,
    });
    rpc.mockImplementation(async (name: string) => ({
      data: name === "reserve_system_ai_match_analysis" ? [{ reservation_outcome: "queued" }] : 77,
      error: null,
    }));
    const raw = apiFootballFixtureSchema.parse(fixture);
    delete raw.statistics;
    await service.ingestFixture(raw, true);
    expect(rpc).toHaveBeenCalledWith(
      "reserve_system_ai_match_analysis",
      expect.objectContaining({ p_allowed_league_ids: [500] }),
    );
  });
  it("quarantines permanent provider errors on the first delivery", async () => {
    const { service, provider, rpc } = setup();
    rpc.mockResolvedValue({ data: false, error: null });
    provider.getFixturesPage.mockRejectedValue(new ApiFootballRequestError("Plan denied", 403));
    await service.process(
      {
        type: "sync-fixture-page",
        schemaVersion: 2,
        page: 1,
        date: "2026-09-18",
        requestedAt: "2026-09-18T00:00:00Z",
        correlationId: "0198b135-d9d0-7000-8000-000000000001",
      },
      { deliveryCount: 1, messageId: "test" },
    );
    expect(rpc).toHaveBeenCalledWith("record_football_sync_dead_letter", expect.any(Object));
    expect(rpc).not.toHaveBeenCalledWith("record_football_sync_processed", expect.any(Object));
  });
  it("records a season plan restriction instead of leaving an unexplained empty standings page", async () => {
    const { service, provider, q } = setup();
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: { standings: true }, league: { api_football_id: 39 } },
      error: null,
    });
    provider.getStandings.mockRejectedValue(new ApiFootballRequestError("Plan denied", 403));
    await service.syncStandings(500);
    expect(q.update).toHaveBeenCalledWith(
      expect.objectContaining({ standings_status: "plan_limited" }),
    );
    expect(provider.getStandings).toHaveBeenCalledWith(39, 2026);
  });
  it("clears a successfully empty standings response without retaining an old table", async () => {
    const { service, provider, q, rpc } = setup();
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: { standings: true }, league: { api_football_id: 39 } },
      error: null,
    });
    provider.getStandings.mockResolvedValue([]);
    await service.syncStandings(500);
    expect(rpc).toHaveBeenCalledWith("ingest_api_football_standings", {
      p_season_id: 500,
      payload: [],
    });
    expect(q.update).toHaveBeenCalledWith(expect.objectContaining({ standings_status: "empty" }));
  });
  it("writes valid fixtures around a conflicting row, without falsely acknowledging the whole page", async () => {
    const { service, rpc } = setup();
    const stored: number[] = [];
    rpc.mockImplementation(async (_: string, { payload }: { payload: number[] }) => {
      if (payload.includes(2)) return { error: { code: "23505" } };
      stored.push(...payload);
      return { error: null };
    });
    await expect(service.ingestBatch([1, 2, 3, 4], "fixture")).rejects.toThrow("23505");
    expect(stored).toEqual([1, 3, 4]);
  });

  it("batches the live scan and still reconciles full fixture details", async () => {
    const { service, provider, rpc } = setup();
    const raw = apiFootballFixtureSchema.parse(fixture);
    provider.getInplayLivescores.mockResolvedValue([raw]);
    await service.syncLive(false);
    expect(rpc).toHaveBeenCalledWith(
      "ingest_api_football_batch",
      expect.objectContaining({ p_kind: "fixture", payload: [raw] }),
    );
    expect(provider.getFixtureDetails).toHaveBeenCalledWith([1636285]);
  });

  it("reconciles persisted matches even when they disappear from live after a restart", async () => {
    const { service, provider } = setup();
    await service.syncLive(false);
    expect(provider.getFixtureDetails).toHaveBeenCalledWith([1636285]);
  });
  it("stores a snapshot with an observation timestamp and returns the internal ID", async () => {
    const { service, rpc } = setup();
    const raw = apiFootballFixtureSchema.parse(fixture);
    delete raw.statistics;
    expect(await service.ingestFixture(raw, false, "2026-09-18T00:00:00Z")).toBe(77);
    expect(rpc).toHaveBeenCalledWith("ingest_api_football_fixture", {
      payload: raw,
      p_fetched_at: "2026-09-18T00:00:00Z",
    });
  });
  it("propagates ingestion failure instead of acknowledging an unwritten score", async () => {
    const { service, rpc } = setup();
    rpc.mockResolvedValue({ error: { code: "42703" } });
    await expect(
      service.ingestFixture(apiFootballFixtureSchema.parse(fixture), false),
    ).rejects.toThrow("42703");
  });
});
