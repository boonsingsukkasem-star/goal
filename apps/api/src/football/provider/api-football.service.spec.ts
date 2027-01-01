import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiFootballRequestError, ApiFootballService } from "./api-football.service";
import { apiFootballFixtureSchema } from "./api-football.schemas";
import fixture from "./__fixtures__/finished-match.json";
function service(free = false) {
  const config = {
    get: (key: string) =>
      ({
        API_FOOTBALL_API_KEY: "test-api-football-key",
        API_FOOTBALL_BASE_URL: "https://v3.football.api-sports.io",
        API_FOOTBALL_TIMEOUT_MS: 8000,
        API_FOOTBALL_LEAGUE_IDS: [],
      })[key],
  };
  const value = new ApiFootballService(config as never);
  vi.spyOn(value, "subscription").mockResolvedValue({
    free,
    checkedAt: Date.now(),
    remaining: 1000,
    limit: 1000,
    observed: 0,
  });
  return value;
}
const envelope = (response: unknown[], extra = {}) =>
  new Response(
    JSON.stringify({
      errors: [],
      results: response.length,
      paging: { current: 1, total: 1 },
      response,
      ...extra,
    }),
  );
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const statusResponse = (current: number) =>
  new Response(
    JSON.stringify({
      response: {
        subscription: { plan: "Free", active: true },
        requests: { current, limit_day: 100 },
      },
    }),
  );
describe("UTC provider budget", () => {
  it("rechecks a delayed reset after five minutes instead of waiting for another day", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T00:00:09Z"));
    const api = service(true);
    vi.mocked(api.subscription).mockRestore();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(statusResponse(95))
      .mockResolvedValueOnce(statusResponse(0))
      .mockResolvedValueOnce(envelope([]));
    await expect(api.getInplayLivescores()).rejects.toMatchObject({ retryAfterSeconds: 300 });
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300_000);
    await expect(api.getInplayLivescores()).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it.each([94, 95])("does not carry %i reservations into a new UTC day", async (current) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T23:59:45Z"));
    const api = service(true);
    vi.mocked(api.subscription).mockRestore();
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    Object.assign(api, { supabase: { getClient: () => ({ rpc }) } });
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(statusResponse(current))
      .mockResolvedValueOnce(statusResponse(0))
      .mockResolvedValueOnce(envelope([]));
    await api.subscription();
    vi.setSystemTime(new Date("2027-01-01T00:00:05Z"));
    await expect(api.getInplayLivescores()).resolves.toEqual([]);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("reserve_api_football_request", {
      p_day: "2027-01-01",
      p_limit: 100,
      p_observed: 0,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("keeps the request reservation on the day sampled even when a cached promise resolves across midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T23:59:59.999Z"));
    const api = service(true);
    vi.mocked(api.subscription).mockRestore();
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    Object.assign(api, { supabase: { getClient: () => ({ rpc }) } });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(statusResponse(94))
      .mockResolvedValueOnce(statusResponse(0))
      .mockResolvedValueOnce(envelope([]));
    await api.subscription();
    const request = api.getInplayLivescores();
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    await request;
    expect(rpc).toHaveBeenCalledExactlyOnceWith("reserve_api_football_request", {
      p_day: "2027-01-01",
      p_limit: 100,
      p_observed: 0,
    });
  });
  it("distinguishes the smaller hourly interactive allowance from daily exhaustion", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T13:59:15Z"));
    const api = service(true);
    vi.mocked(api.subscription).mockRestore();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(statusResponse(63))
      .mockResolvedValueOnce(envelope([]));
    await expect(api.getStandings(39, 2026, true)).rejects.toMatchObject({
      name: "ApiFootballRequestError",
      status: 429,
      retryAfterSeconds: 45,
    });
    await expect(api.getInplayLivescores()).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("rechecks a status request still in flight at UTC midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
    const api = service(true);
    vi.mocked(api.subscription).mockRestore();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(async () => {
        vi.setSystemTime(new Date("2027-01-01T00:00:01Z"));
        return statusResponse(95);
      })
      .mockResolvedValueOnce(statusResponse(1));
    const plans = await Promise.all([api.subscription(), api.subscription()]);
    expect(plans.map((p) => p.observed)).toEqual([1, 1]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])(
    "backs off only until rollover when the daily reserve is reached in the ledger or status (ledger %s)",
    async (ledger) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-31T23:59:45Z"));
      const api = service(true);
      vi.mocked(api.subscription).mockRestore();
      const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
      Object.assign(api, { supabase: { getClient: () => ({ rpc }) } });
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(statusResponse(ledger ? 94 : 95));
      await expect(api.getInplayLivescores()).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: 15,
        name: "ApiFootballDailyBudgetError",
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});
describe("API-Football boundary", () => {
  it("preserves the event while discarding invalid clocks that would reject an entire match batch", () => {
    const times = [
      { elapsed: -5, extra: null },
      { elapsed: 90, extra: 61 },
      { elapsed: 240, extra: 60 },
      { elapsed: 0, extra: null },
      { elapsed: 241, extra: 1 },
    ];
    const match = apiFootballFixtureSchema.parse({
      ...fixture,
      events: times.map((time) => ({ time, detail: "Yellow Card" })),
    });
    expect(match.events?.map((event) => event.time)).toEqual([
      { elapsed: null, extra: null },
      { elapsed: 90, extra: null },
      times[2],
      times[3],
      { elapsed: null, extra: null },
    ]);
    expect(match.events?.[0]?.detail).toBe("Yellow Card");
  });
  it("coalesces subscription checks and cools down an upstream access denial", async () => {
    const api = service();
    vi.mocked(api.subscription).mockRestore();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => envelope([], { errors: { access: "denied" } }));
    const attempts = await Promise.allSettled([api.subscription(), api.subscription()]);
    expect(attempts.map((item) => item.status)).toEqual(["rejected", "rejected"]);
    await expect(api.subscription()).rejects.toMatchObject({ status: 403 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("validates a real finished fixture with all detail sections", () => {
    expect(apiFootballFixtureSchema.parse(fixture).events).toHaveLength(15);
  });
  it("keeps omitted sections distinct from empty sections", () => {
    const {
      events: _events,
      lineups: _lineups,
      statistics: _statistics,
      players: _players,
      ...summary
    } = fixture;
    expect(apiFootballFixtureSchema.parse(summary)).not.toHaveProperty("lineups");
    expect(apiFootballFixtureSchema.parse({ ...summary, lineups: [] })).toHaveProperty(
      "lineups",
      [],
    );
  });
  it("sends a header key, never a URL token, and batches at most 20", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(envelope([]))
      .mockResolvedValueOnce(envelope([fixture]));
    await service().getFixtureDetails([...Array.from({ length: 20 }, (_, i) => i + 1), 1636285]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, options] = fetch.mock.calls[0]!;
    expect(new URL(String(url)).searchParams.get("ids")?.split("-")).toHaveLength(20);
    expect(String(url)).not.toContain("test-api");
    expect(options?.headers).toEqual({ "x-apisports-key": "test-api-football-key" });
  });
  it("handles HTTP 200 errors as failures rather than empty fixtures", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      envelope([], { errors: { plan: "Not available" } }),
    );
    await expect(service().getFixturesPage("2026-09-18", "2026-09-18")).rejects.toMatchObject({
      status: 403,
    });
  });
  it("backs off on rate limits even when they arrive in HTTP 200", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(envelope([], { errors: { rateLimit: "Too many requests" } }));
    const api = service();
    await expect(api.getInplayLivescores()).rejects.toBeInstanceOf(ApiFootballRequestError);
    await expect(api.getInplayLivescores()).rejects.toMatchObject({ status: 429 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("uses one bounded multi-match request on Free and deduplicates ids", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => envelope([fixture]));
    await service(true).getFixtureDetails([1636285, 2, 2]);
    expect(new URL(String(fetch.mock.calls[0]![0])).searchParams.get("ids")).toBe("1636285-2");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects unrelated match ids before persisting any of a batch", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => envelope([fixture]));
    await expect(service(true).getFixtureDetails([1, 2])).rejects.toMatchObject({ status: 502 });
    await expect(service(true).getFixture(1)).rejects.toMatchObject({ status: 502 });
  });
  it("never fans out a Free scan past the first twenty ids", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => envelope([]));
    await service(true).getFixtureDetails(Array.from({ length: 43 }, (_, index) => index + 1));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      new URL(String(fetch.mock.calls[0]![0])).searchParams.get("ids")?.split("-"),
    ).toHaveLength(20);
  });
  it("remembers a batch restriction without spending a second hourly request", async () => {
    const api = service(true);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(envelope([], { errors: { plan: "unavailable" } }))
      .mockResolvedValueOnce(envelope([fixture]));
    await expect(api.getFixtureDetails([1636285, 2])).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await api.getFixtureDetails([1636285, 2]);
    expect(new URL(String(fetch.mock.calls[1]![0])).searchParams.get("id")).toBe("1636285");
  });
  it("reserves the hourly allowance for interactive standings and searches but honors the scheduled standings slot", async () => {
    const api = service(true);
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    Object.assign(api, { supabase: { getClient: () => ({ rpc }) } });
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    await expect(api.getStandings(39, 2026, true)).rejects.toMatchObject({ status: 429 });
    await expect(api.request("teams", { search: "Madrid" }, true)).rejects.toMatchObject({
      status: 429,
    });
    await expect(api.getStandings(39, 2026)).rejects.toMatchObject({ status: 429 });
    const max = 1000 - 3 * (24 - new Date().getUTCHours());
    expect(rpc.mock.calls.map((call) => call[1].p_limit)).toEqual([max, max, 1000]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("reserves live scan capacity atomically for on-demand Free details only", async () => {
    const api = service(true);
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    Object.assign(api, { supabase: { getClient: () => ({ rpc }) } });
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(api.getFixtureDetails([1636285, 2], true)).rejects.toMatchObject({ status: 429 });
    expect(rpc.mock.calls[0]?.[1].p_limit).toBe(1000 - 3 * (24 - new Date().getUTCHours()));
    await expect(api.getFixtureDetails([1636285, 2])).rejects.toMatchObject({ status: 429 });
    expect(rpc.mock.calls[1]?.[1].p_limit).toBe(1000);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not send a page or league without season for date calendar requests", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(envelope([]));
    await service().getFixturesPage("2026-09-18", "2026-09-18");
    expect(new URL(String(fetch.mock.calls[0]![0])).searchParams.toString()).toBe(
      "date=2026-09-18&timezone=UTC",
    );
  });
});
