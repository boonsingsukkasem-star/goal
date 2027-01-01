import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiFootballRequestError,
  ApiFootballDailyBudgetError,
} from "./provider/api-football.service";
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
    "is",
    "in",
    "neq",
    "gte",
    "lt",
    "lte",
    "gt",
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
    getLeagues: vi.fn().mockResolvedValue([]),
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
  const queue = { publish: vi.fn().mockResolvedValue({ messageId: "queued" }) };
  const service = new FootballSyncService(
    provider as never,
    { getClient: () => client } as never,
    queue as never,
    config as never,
    football as never,
    aiOutbox as never,
    notifications as never,
  );
  return { service, provider, rpc, q, config, follows, notifications, queue };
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
  it("refreshes the core dates and only claimed extra dates on Free", async () => {
    const { service, provider, rpc, queue } = setup();
    provider.subscription.mockResolvedValue({ free: true });
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    rpc
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: [day(-2)], error: null });
    await service.process(
      {
        type: "sync-fixture-window",
        schemaVersion: 2,
        startDate: day(-3),
        endDate: day(3),
        correlationId: "test",
        requestedAt: new Date().toISOString(),
      },
      { deliveryCount: 1, messageId: "first" },
    );
    expect(rpc).toHaveBeenCalledWith("claim_football_calendar_days", {
      p_candidates: [-2, 2, -3, 3].map(day),
      p_limit: 4,
    });
    expect(queue.publish.mock.calls.map(([, job]) => job.date)).toEqual([0, -1, 1, -2].map(day));
  });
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

describe("hourly Free final scores", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  function hourly(now: string, pending: number[]) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const context = setup();
    const { q, provider } = context;
    provider.subscription.mockResolvedValue({ free: true });
    provider.getFixturesPage.mockResolvedValue({ data: [], hasMore: false });
    q.maybeSingle!.mockResolvedValue({
      data: { live_updated_at: new Date(Date.now() - 3600_000).toISOString() },
      error: null,
    });
    q.then!.mockImplementation((resolve) =>
      resolve({
        data: pending.map((api_football_id) => ({ api_football_id })),
        error: null,
      }),
    );
    return context;
  }

  it("does not consume the hourly scan when the provider still reports yesterday's usage", async () => {
    const { service, provider, rpc } = hourly("2027-01-01T00:00:09Z", []);
    provider.subscription.mockResolvedValue({ free: true, remaining: 5, limit: 100 });
    await expect(service.syncLive(false)).rejects.toBeInstanceOf(ApiFootballDailyBudgetError);
    expect(rpc).not.toHaveBeenCalled();
    expect(provider.getInplayLivescores).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300_000);
    provider.subscription.mockResolvedValue({ free: true, remaining: 100, limit: 100 });
    await service.syncLive(false);
    expect(rpc).toHaveBeenCalledWith(
      "try_acquire_cron_lock",
      expect.objectContaining({ p_ttl_seconds: 3600 }),
    );
    expect(provider.getInplayLivescores).toHaveBeenCalledTimes(1);
  });
  it("bounds the worker lease at UTC midnight, including a denied scan", async () => {
    const { service, provider, rpc } = hourly("2026-12-31T23:58:00Z", []);
    provider.getInplayLivescores.mockRejectedValue(new ApiFootballRequestError("quota", 429));
    await expect(service.syncLive(false)).rejects.toMatchObject({ status: 429 });
    expect(rpc).toHaveBeenCalledWith(
      "try_acquire_cron_lock",
      expect.objectContaining({ p_lock_key: "api-football:free-hourly", p_ttl_seconds: 120 }),
    );
  });
  it("settles only unresolved scored finals, keeps the current live events and stages one fanout per match", async () => {
    const { service, provider, rpc, follows, q } = hourly(
      "2026-12-31T14:15:00Z",
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
    );
    const live = match(1, "HT", 50);
    const final = {
      ...match(2, "FT", 120),
      events: [],
      score: {},
      lineups: [],
      players: [],
      statistics: [],
    };
    const missing = { ...match(6, "FT", 100), goals: { home: null, away: 1 } };
    provider.getInplayLivescores.mockResolvedValue([live]);
    provider.getFixturesPage.mockResolvedValue({
      data: [
        match(1, "FT", 120),
        final,
        final,
        match(3, "AET", 150),
        match(4, "PEN", 155),
        match(5, "2H", 91),
        missing,
        match(7, "NS", 145),
        match(8, "FT", -12),
        match(9, "FT", 1440),
        match(10, "FT", 135),
      ],
    });
    provider.getFixtureDetails.mockResolvedValue([match(2, "FT", 120)]);
    await service.syncLive(false);
    expect(provider.getInplayLivescores).toHaveBeenCalledTimes(1);
    expect(provider.getFixturesPage).toHaveBeenCalledExactlyOnceWith("2026-12-31", "2026-12-31", 1);
    expect(provider.getFixtureDetails).toHaveBeenCalledTimes(1);
    expect(q.or).toHaveBeenCalledWith(expect.stringContaining("state_code.in.(NS,TBD"));
    const writes = rpc.mock.calls.filter(([name]) => name === "ingest_api_football_batch");
    expect(writes[0]?.[1].payload).toEqual([live]);
    const settled = writes[1]?.[1].payload;
    expect(settled.map((row: typeof final) => row.fixture.id)).toEqual([2, 3, 4]);
    expect(settled[0].goals).toEqual(final.goals);
    for (const section of ["events", "lineups", "statistics", "players", "score"])
      expect(settled[0]).not.toHaveProperty(section);
    expect(follows.in).toHaveBeenCalledExactlyOnceWith("api_football_id", [1, 2, 3, 4]);
    expect(rpc.mock.calls.some(([name]) => name === "record_football_calendar_date")).toBe(false);
  });

  it("finds late fixtures beyond 500 rows with one daily request and records confirmed schedule changes only for unstarted games", async () => {
    const { service, provider, q, rpc, follows } = hourly("2026-12-31T19:00:00Z", []);
    q.then!.mockImplementationOnce((resolve) =>
      resolve({
        data: Array.from({ length: 500 }, (_, i) => ({
          api_football_id: i + 1,
          state_code: i === 1 ? "2H" : "NS",
        })),
        error: null,
      }),
    ).mockImplementationOnce((resolve) =>
      resolve({
        data: [
          { api_football_id: 501, state_code: "TBD" },
          { api_football_id: 502, state_code: "NS" },
        ],
        error: null,
      }),
    );
    const changed = (id: number, code: string) => ({
      ...match(id, code, 145),
      goals: { home: null, away: null },
      events: [],
      score: {},
    });
    provider.getFixturesPage.mockResolvedValue({
      data: [
        changed(1, "PST"),
        changed(2, "CANC"),
        changed(501, "CANC"),
        match(502, "FT", 120),
        changed(503, "CANC"),
      ],
    });
    await service.syncLive(false);
    expect(q.gt).toHaveBeenCalledWith("api_football_id", 500);
    expect(provider.getFixturesPage).toHaveBeenCalledTimes(1);
    const writes = rpc.mock.calls.filter(([name]) => name === "ingest_api_football_batch");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.[1].payload.map((r: typeof fixture) => r.fixture.id)).toEqual([1, 501, 502]);
    expect(writes[0]?.[1].payload[0]).not.toHaveProperty("events");
    expect(follows.in).toHaveBeenCalledWith("api_football_id", [502]);
  });

  it.each(["2027-01-01T01:30:00Z", "2027-01-01T15:10:00Z"])(
    "uses yesterday instead of a detail after UTC rollover or a gap at %s",
    async (now) => {
      const { service, provider, q, follows } = hourly(now, [1, 2]);
      q.maybeSingle!.mockResolvedValue({
        data: { live_updated_at: "2026-12-31T23:00:00Z" },
        error: null,
      });
      const final = match(2, "FT", (Date.now() - Date.parse("2026-12-31T23:30:00Z")) / 60_000);
      provider.getFixturesPage
        .mockResolvedValueOnce({ data: [] })
        .mockResolvedValueOnce({ data: [final] });
      await service.syncLive(false);
      expect(provider.getFixturesPage.mock.calls).toEqual([
        ["2027-01-01", "2027-01-01", 1],
        ["2026-12-31", "2026-12-31", 1],
      ]);
      expect(provider.getFixtureDetails).not.toHaveBeenCalled();
      if (new Date(now).getUTCHours() < 6)
        expect(follows.in).toHaveBeenCalledWith("api_football_id", [2]);
      else expect(follows.in).not.toHaveBeenCalled();
    },
  );

  it("keeps the live scan fresh and stages it when a date snapshot is unavailable", async () => {
    const { service, provider, q, follows } = hourly("2026-12-31T15:00:00Z", [15, 16]);
    provider.getInplayLivescores.mockResolvedValue([match(15, "2H", 80)]);
    provider.getFixturesPage.mockRejectedValue(
      new ApiFootballRequestError("Snapshot unavailable", 502),
    );
    await expect(service.syncLive(false)).resolves.toBeUndefined();
    expect(provider.getFixturesPage).toHaveBeenCalledTimes(1);
    expect(follows.in).toHaveBeenCalledWith("api_football_id", [15]);
    expect(q.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ live_updated_at: new Date().toISOString() }),
    );
  });

  it("does not spend quota if the shared Free lease is held", async () => {
    const { service, provider, rpc } = hourly("2026-12-31T15:00:00Z", [12]);
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await service.syncLive(false);
    expect(provider.getInplayLivescores).not.toHaveBeenCalled();
    expect(provider.getFixtureDetails).not.toHaveBeenCalled();
    expect(provider.getFixturesPage).not.toHaveBeenCalled();
  });

  it("fills the existing batch with newly finished matches first and keeps the live queue order", async () => {
    const { service, provider, q, config } = hourly("2026-12-31T16:00:00Z", [42]);
    config.get.mockImplementation((key) => (key === "FOOTBALL_DETAIL_BATCH_SIZE" ? 2 : []));
    provider.getInplayLivescores.mockResolvedValue([match(7, "2H", 68)]);
    const final = { ...match(42, "FT", 120), goals: { home: 0, away: 0 } };
    provider.getFixturesPage.mockResolvedValue({ data: [final] });
    q.then!.mockImplementationOnce((resolve) =>
      resolve({ data: [{ api_football_id: 42 }], error: null }),
    ).mockImplementationOnce((resolve) =>
      resolve({ data: [7, 8].map((api_football_id) => ({ api_football_id })), error: null }),
    );
    provider.getFixtureDetails.mockResolvedValue([final, match(7, "2H", 68)]);
    const save = vi.spyOn(service, "ingestFixture");
    await service.syncLive(false);
    expect(provider.getFixtureDetails).toHaveBeenCalledExactlyOnceWith([42, 7]);
    expect(save.mock.calls.map(([row]) => row.fixture.id)).toEqual([42, 7]);
  });

  it("prevents incomplete details from erasing new and previously saved final scores", async () => {
    const { service, provider, q } = hourly("2026-12-31T16:00:00Z", [42]);
    provider.getFixturesPage.mockResolvedValue({ data: [match(42, "FT", 120)] });
    q.then!.mockImplementationOnce((resolve) =>
      resolve({ data: [{ api_football_id: 42 }], error: null }),
    ).mockImplementationOnce((resolve) =>
      resolve({
        data: [42, 43].map((api_football_id) => ({ api_football_id, state_code: "FT" })),
        error: null,
      }),
    );
    provider.getFixtureDetails.mockResolvedValue([
      { ...match(42, "FT", 120), goals: { home: 1, away: null } },
      match(43, "2H", 110),
    ]);
    const save = vi.spyOn(service, "ingestFixture");
    await service.syncLive(false);
    expect(provider.getFixtureDetails).toHaveBeenCalledExactlyOnceWith([42, 43]);
    expect(save).not.toHaveBeenCalled();
  });

  it("uses a spare detail slot when yesterday has no pending fixtures", async () => {
    const { service, provider, q } = hourly("2027-01-01T03:00:00Z", [7]);
    q.then!.mockImplementationOnce((resolve) =>
      resolve({ data: [{ api_football_id: 7 }], error: null }),
    ).mockImplementationOnce((resolve) => resolve({ data: [], error: null }));
    provider.getFixturesPage.mockResolvedValue({ data: [match(7, "FT", 120)] });
    provider.getFixtureDetails.mockResolvedValue([match(7, "2H", 120)]);
    const details = vi.spyOn(service, "ingestFixture");
    await service.syncLive(false);
    expect(provider.getFixturesPage).toHaveBeenCalledExactlyOnceWith("2027-01-01", "2027-01-01", 1);
    expect(provider.getFixtureDetails).toHaveBeenCalledExactlyOnceWith([7]);
    expect(details).not.toHaveBeenCalled();
  });

  it("reports a daily budget stop with the successful live check even when the detail step cannot run", async () => {
    const { service, provider, q } = hourly("2026-12-31T23:57:00Z", [7]);
    provider.getFixtureDetails.mockRejectedValue(new ApiFootballDailyBudgetError());
    await service.syncLive(false);
    expect(q.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        live_updated_at: new Date().toISOString(),
        issue_code: "daily_quota",
      }),
    );
  });
  it("persists the daily limit once and never records a rejected scan as successful", async () => {
    const { service, provider, q, rpc } = hourly("2026-12-31T23:57:00Z", []);
    rpc.mockResolvedValueOnce({ data: false, error: null });
    provider.getInplayLivescores.mockRejectedValue(new ApiFootballDailyBudgetError());
    await service.process(
      {
        type: "sync-live-updates",
        mode: "scan",
        schemaVersion: 2,
        requestedAt: new Date().toISOString(),
        correlationId: "quota-test",
      },
      { deliveryCount: 1, messageId: "quota-test" },
    );
    expect(q.update).toHaveBeenCalledWith(expect.objectContaining({ issue_code: "daily_quota" }));
    expect(rpc).toHaveBeenCalledWith(
      "record_football_sync_dead_letter",
      expect.objectContaining({ p_delivery_count: 1 }),
    );
    expect(rpc).not.toHaveBeenCalledWith("record_football_sync_processed", expect.anything());
  });
  it("stops after a quota denial without suppressing live fanout or clearing the warning", async () => {
    const { service, provider, q, follows } = hourly("2027-01-01T03:00:00Z", [7]);
    provider.getInplayLivescores.mockResolvedValue([match(15, "2H", 80)]);
    provider.getFixturesPage.mockRejectedValue(new ApiFootballRequestError("Daily quota", 429));
    await service.syncLive(false);
    expect(provider.getFixturesPage).toHaveBeenCalledTimes(1);
    expect(provider.getFixtureDetails).not.toHaveBeenCalled();
    expect(follows.in).toHaveBeenCalledWith("api_football_id", [15]);
    expect(q.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        live_updated_at: new Date().toISOString(),
        issue_code: "quota",
      }),
    );
  });
});

describe("API-Football synchronization", () => {
  it.each([120, 7200])(
    "retains a completed score on an incomplete detail lookup %i minutes after kickoff",
    async (minutes) => {
      const { service, provider, q } = setup();
      const invalid = { ...match(42, "FT", minutes), goals: { home: null, away: 0 } };
      provider.subscription.mockResolvedValue({ free: true });
      provider.getFixture.mockResolvedValue(invalid);
      provider.getFixtureDetails.mockResolvedValue([invalid]);
      q.maybeSingle!.mockResolvedValue({
        data: { api_football_id: 42, starts_at: invalid.fixture.date, state_code: "FT" },
        error: null,
      });
      const save = vi.spyOn(service, "ingestFixture");
      const batch = vi.spyOn(service, "ingestBatch");
      expect(await service.refreshFixtureIfDue(77)).toBe("unavailable");
      expect(save).not.toHaveBeenCalled();
      expect(batch).not.toHaveBeenCalled();
    },
  );

  it.each(["PST", "CANC"])(
    "recovers a previously unstarted historical match as %s without replaying alerts",
    async (code) => {
      const { service, provider, q, notifications } = setup();
      const changed = { ...match(42, code, 7200), goals: { home: null, away: null } };
      provider.subscription.mockResolvedValue({ free: true });
      provider.getFixtureDetails.mockResolvedValue([changed]);
      q.maybeSingle!.mockResolvedValue({
        data: { api_football_id: 42, starts_at: changed.fixture.date, state_code: "NS" },
        error: null,
      });
      const batch = vi.spyOn(service, "ingestBatch").mockResolvedValue();
      await expect(service.refreshFixtureIfDue(77)).resolves.toBeUndefined();
      expect(batch).toHaveBeenCalledWith([changed], "fixture", expect.any(String));
      expect(notifications.stageFixtureNotifications).not.toHaveBeenCalled();
    },
  );

  it("keeps a detail quota failure isolated from shared live feed status", async () => {
    const { service, provider, q, rpc } = setup();
    q.maybeSingle!.mockResolvedValue({
      data: {
        api_football_id: 42,
        state_code: "FT",
        starts_at: new Date(Date.now() - 7200_000).toISOString(),
        detail_checked_at: null,
      },
      error: null,
    });
    provider.subscription.mockResolvedValue({ free: true });
    provider.getFixture.mockRejectedValue(new ApiFootballRequestError("quota reserve", 429));
    expect(await service.refreshFixtureIfDue(77)).toBe("quota");
    expect(rpc).toHaveBeenCalledWith("release_cron_lock", {
      p_lock_key: "api-football:detail:77",
      p_owner_token: rpc.mock.calls[0]![1].p_owner_token,
    });
    expect(q.update).not.toHaveBeenCalled();
  });
  it("fills selected and nearby missing finals together on Free without replaying AI or regressing finals", async () => {
    const { service, provider, q } = setup();
    const selected = match(42, "FT", 7200);
    provider.subscription.mockResolvedValue({ free: true });
    q.maybeSingle!.mockResolvedValue({
      data: {
        api_football_id: 42,
        season_id: 17,
        state_code: "FT",
        starts_at: selected.fixture.date,
        detail_checked_at: null,
      },
      error: null,
    });
    q.then!.mockImplementation((resolve) =>
      resolve({ data: [{ api_football_id: 43 }, { api_football_id: 44 }], error: null }),
    );
    const other = match(43, "FT", 7200);
    provider.getFixtureDetails.mockResolvedValue([other, match(44, "2H", 7200), selected]);
    const save = vi.spyOn(service, "ingestBatch").mockResolvedValue();
    await service.refreshFixtureIfDue(77);
    expect(q.eq).toHaveBeenCalledWith("season_id", 17);
    expect(q.is).toHaveBeenCalledWith("detail_checked_at", null);
    expect(provider.getFixtureDetails).toHaveBeenCalledExactlyOnceWith([42, 43, 44], true);
    expect(save).toHaveBeenCalledWith([selected, other], "fixture", expect.any(String));
  });
  it("uses the configured detail batch in a single hourly Free request", async () => {
    const { service, provider, q } = setup();
    provider.subscription.mockResolvedValue({ free: true });
    q.then!.mockImplementation((resolve) =>
      resolve({ data: [{ api_football_id: 7 }, { api_football_id: 8 }], error: null }),
    );
    provider.getInplayLivescores.mockResolvedValue([match(7, "1H", 12), match(8, "2H", 72)]);
    provider.getFixturesPage.mockResolvedValue({ data: [] });
    q.maybeSingle!.mockResolvedValue({
      data: { live_updated_at: new Date().toISOString() },
      error: null,
    });
    await service.syncLive(false);
    expect(q.limit).toHaveBeenCalledWith(20);
    expect(provider.getFixtureDetails).toHaveBeenCalledWith([7, 8]);
  });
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
    expect(provider.getFixture).toHaveBeenCalledWith(1636285, false);
  });

  it("probes standings when a season created by a fixture has no coverage metadata", async () => {
    const { service, provider, q } = setup();
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: {}, league: { api_football_id: 39 } },
      error: null,
    });
    await service.syncStandings(500);
    expect(provider.getStandings).toHaveBeenCalledWith(39, 2026, false);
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

  it("protects the next live scan when a Free league page tries to refresh and keeps the prior check time", async () => {
    const { service, provider, q, rpc } = setup();
    provider.subscription.mockResolvedValue({ free: true });
    q.maybeSingle!.mockResolvedValue({
      data: { id: 500, standings_status: "available" },
      error: null,
    });
    q.single!.mockResolvedValue({
      data: { year: 2026, coverage: { standings: true }, league: { api_football_id: 39 } },
      error: null,
    });
    provider.getStandings.mockRejectedValue(new ApiFootballRequestError("Reserved for live", 429));
    await expect(service.refreshStandingsIfDue(8, 500)).resolves.toBe("quota");
    expect(provider.getStandings).toHaveBeenCalledExactlyOnceWith(39, 2026, true);
    expect(q.update).not.toHaveBeenCalled();
    const lease = rpc.mock.calls.find(([name]) => name === "try_acquire_cron_lock")![1];
    expect(rpc).toHaveBeenCalledWith("release_cron_lock", {
      p_lock_key: lease.p_lock_key,
      p_owner_token: lease.p_owner_token,
    });
    expect(rpc).not.toHaveBeenCalledWith("ingest_api_football_standings", expect.anything());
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
    expect(provider.getStandings.mock.calls).toEqual([[39, 2025, false]]);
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
    expect(provider.getStandings).toHaveBeenCalledWith(39, 2026, false);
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
    expect(provider.getStandings).toHaveBeenCalledWith(39, 2026, false);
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
  it.each(["23505", "23514"])(
    "writes valid fixtures around a row failing %s without acknowledging the whole page",
    async (code) => {
      const { service, rpc } = setup();
      const stored: number[] = [];
      rpc.mockImplementation(async (_: string, { payload }: { payload: number[] }) => {
        if (payload.includes(2)) return { error: { code } };
        stored.push(...payload);
        return { error: null };
      });
      await expect(service.ingestBatch([1, 2, 3, 4], "fixture")).rejects.toThrow(code);
      expect(stored).toEqual([1, 3, 4]);
    },
  );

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
    expect(provider.getFixturesPage).not.toHaveBeenCalled();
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
