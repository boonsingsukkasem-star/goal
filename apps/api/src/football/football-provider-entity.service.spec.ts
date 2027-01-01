import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { FootballProviderEntityService } from "./football-provider-entity.service";

describe("API-Football search pagination", () => {
  it.each(["team", "league"] as const)("keeps countries on same-name %s results", async (kind) => {
    const q = {
      select: () => q,
      not: () => q,
      order: () => q,
      range: async () => ({
        data: [
          { id: 1, name: "United", country_name: "England" },
          { id: 2, name: "United", country_name: "Ghana" },
          { id: 3, name: "United", country_name: null },
        ],
      }),
    };
    const service = new FootballProviderEntityService(
      { getClient: () => ({ from: () => q, rpc: async () => ({ data: [] }) }) } as never,
      {} as never,
    );
    const result = await service.list(kind, { page: 1, perPage: 3, query: null });
    expect(result.data).toMatchObject([{ country: "England" }, { country: "Ghana" }, { id: 3 }]);
    expect(result.data[2]).not.toHaveProperty("country");
  });
  it("batches league context for teams missing a country and keeps results when the lookup fails", async () => {
    const q = {
      select: () => q,
      not: () => q,
      order: () => q,
      range: async () => ({
        data: [
          { id: 1, name: "United", country_name: "England" },
          { id: 2, name: "United" },
          { id: 3, name: "City" },
        ],
      }),
    };
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [{ team_id: 2, league_name: "Premier League", country_name: "Ghana" }],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    const service = new FootballProviderEntityService(
      { getClient: () => ({ from: () => q, rpc }) } as never,
      {} as never,
    );
    const request = { page: 1, perPage: 3, query: null };
    const { data } = await service.list("team", request);
    expect(rpc).toHaveBeenCalledWith("football_team_recent_leagues", { p_team_ids: [2, 3] });
    expect(data[1]).toMatchObject({ recentLeague: { name: "Premier League", country: "Ghana" } });
    expect(data[1]).not.toHaveProperty("country");
    expect(data[2]).not.toHaveProperty("recentLeague");
    expect((await service.list("team", request)).data).toHaveLength(3);
  });
  it("searches league and country together, retaining saved order for every cursor", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          { id: 11, name: "Premier League", country_name: "England" },
          { id: 12, name: "Premier League 2", country_name: "England" },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ id: 12, name: "Premier League 2", country_name: "England" }],
        error: null,
      });
    const request = vi.fn();
    const service = new FootballProviderEntityService(
      { getClient: () => ({ rpc }) } as never,
      { request } as never,
    );
    const input = { query: "Premier League England", page: 1, perPage: 1 };
    const first = await service.list("league", input);
    expect(first).toMatchObject({
      source: "saved",
      hasMore: true,
      data: [{ id: 11, country: "England" }],
    });
    const last = await service.list("league", { ...input, offset: 1, source: first.source });
    expect(last).toMatchObject({ hasMore: false, data: [{ id: 12 }] });
    expect(rpc).toHaveBeenLastCalledWith("search_football_leagues", {
      p_query: input.query,
      p_offset: 1,
      p_limit: 2,
    });
    expect(request).not.toHaveBeenCalled();
  });
  it("enriches both batches of a full favorites list without losing previously loaded teams", async () => {
    const teams = Array.from({ length: 100 }, (_, n) => ({ id: n + 1, name: "United" }));
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ error: { code: "57014" }, data: null })
      .mockResolvedValueOnce({
        error: null,
        data: [{ team_id: 100, league_name: "Premier League", country_name: "Ghana" }],
      });
    const q = { select: () => q, in: async () => ({ data: teams, error: null }) };
    const service = new FootballProviderEntityService(
      { getClient: () => ({ from: () => q, rpc }) } as never,
      {} as never,
    );
    const refs = teams.map(({ id }) => ({ entityType: "team" as const, entityId: id }));
    await service.getMany(refs);
    expect(rpc).not.toHaveBeenCalled();
    const result = await service.getMany(refs, { recentLeagues: true });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls.flatMap(([, args]) => args.p_team_ids)).toEqual(teams.map((t) => t.id));
    expect(result.size).toBe(100);
    expect(result.get("team:1")).not.toHaveProperty("recentLeague");
    expect(result.get("team:100")).toMatchObject({
      recentLeague: { name: "Premier League", country: "Ghana" },
    });
  });
  it("resends the identical saved query once through PostgREST after a transient JWT failure", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ code: "PGRST303", message: "JWT issued at future" }, { status: 401 }),
      )
      .mockResolvedValueOnce(Response.json([{ id: 23, name: "United", country_name: "England" }]));
    const client = createClient("https://example.invalid", "test-only", {
      global: { fetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const service = new FootballProviderEntityService(
      { getClient: () => client } as never,
      {} as never,
    );
    const result = await service.list("team", {
      page: 3,
      perPage: 2,
      query: "United",
      source: "saved",
    });
    expect(result.data).toMatchObject([{ id: 23, name: "United" }]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [first, second] = fetch.mock.calls;
    expect(first?.[1]?.method).toBe("GET");
    expect(String(second?.[0])).toBe(String(first?.[0]));
    expect(new URL(String(second?.[0])).searchParams.get("offset")).toBe("4");
  });

  it.each([
    ["PGRST303", 401, 2],
    ["PGRST301", 401, 1],
    ["PGRST303", 403, 1],
    ["42501", 403, 1],
  ] as const)("limits retries of a saved read for %s / %i", async (code, status, calls) => {
    const range = vi.fn().mockResolvedValue({ status, error: { code }, data: null });
    const query = { select: () => query, not: () => query, order: () => query, range };
    const request = vi.fn();
    const service = new FootballProviderEntityService(
      { getClient: () => ({ from: () => query }) } as never,
      { request } as never,
    );
    await expect(
      service.list("team", { page: 2, perPage: 5, query: null, source: "saved" }),
    ).rejects.toThrow("Football catalog is unavailable");
    expect(range.mock.calls).toEqual(Array.from({ length: calls }, () => [5, 10]));
    expect(request).not.toHaveBeenCalled();
  });

  it("fills a numbered page across short provider batches without skipping players", async () => {
    const ids: number[] = [];
    let batches = 0;
    const request = vi.fn(async (_path: string, params: { page: number }) => ({
      response: [params.page * 2 - 1, params.page * 2],
      paging: { current: params.page, total: 3 },
    }));
    const client = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: batches
              ? {
                  entity_ids: [...ids],
                  next_page: batches + 1,
                  has_more: batches < 3,
                  updated_at: new Date().toISOString(),
                }
              : null,
            error: null,
          }),
          in: async (_key: string, matches: number[]) => ({
            data: matches.map((id) => ({ id, display_name: "Player " + id })),
            error: null,
          }),
        };
        return q;
      },
      rpc: async (name: string, args: { p_items?: number[] }) => {
        if (name === "store_football_catalog_page") {
          batches += 1;
          ids.push(...args.p_items!);
        }
        return { data: true, error: null };
      },
    };
    const service = new FootballProviderEntityService(
      { getClient: () => client } as never,
      { request } as never,
    );
    const params = { page: 1, perPage: 3, query: "Player", source: "provider" as const };
    const first = await service.list("player", params);
    expect(first.data.map((row) => row.id)).toEqual([1, 2, 3]);
    expect(first.hasMore).toBe(true);
    const second = await service.list("player", { ...params, page: 2 });
    expect(second.data.map((row) => row.id)).toEqual([4, 5, 6]);
    expect(second.hasMore).toBe(false);
    expect(request).toHaveBeenCalledTimes(3);
    expect(request).toHaveBeenCalledWith(expect.any(String), expect.any(Object), true);
  });

  it("keeps the current numbered page retryable when another worker owns the next batch", async () => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({
        data: {
          entity_ids: [1, 2, 3, 4],
          next_page: 2,
          has_more: true,
          updated_at: new Date().toISOString(),
        },
        error: null,
      }),
      in: async () => ({ data: [{ id: 4, display_name: "Player 4" }], error: null }),
    };
    const client = { from: () => q, rpc: async () => ({ data: false, error: null }) };
    const service = new FootballProviderEntityService(
      { getClient: () => client } as never,
      {} as never,
    );
    await expect(
      service.list("player", { page: 2, perPage: 3, query: "Player", source: "provider" }),
    ).rejects.toThrow("refreshing");
  });

  it("supports paging through saved matches without re-probing or switching ordering", async () => {
    const range = vi.fn(async () => ({
      data: [1, 2, 3].map((id) => ({ id, name: "Team " + id })),
      error: null,
    }));
    const q = {
      select: () => q,
      eq: () => q,
      not: () => q,
      order: () => q,
      ilike: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      range,
    };
    const request = vi.fn().mockRejectedValue(new Error("unavailable"));
    const client = { from: () => q, rpc: async () => ({ data: true, error: null }) };
    const service = new FootballProviderEntityService(
      { getClient: () => client } as never,
      { request } as never,
    );
    const first = await service.list("team", { page: 1, perPage: 2, query: "United" });
    expect(first).toMatchObject({ source: "saved", hasMore: true, message: expect.any(String) });
    await service.list("team", { page: 2, perPage: 2, query: "United", source: first.source });
    expect(range).toHaveBeenLastCalledWith(2, 4);
    expect(request).toHaveBeenCalledTimes(1);
    await service.list("team", {
      page: 1,
      perPage: 2,
      query: "United",
      source: "saved",
      offset: 1,
    });
    expect(range).toHaveBeenLastCalledWith(1, 3);
  });
  it("falls back to locally indexed matches when upstream search is unavailable", async () => {
    const q = {
      select: () => q,
      eq: () => q,
      not: () => q,
      order: () => q,
      ilike: vi.fn(() => q),
      maybeSingle: async () => ({ data: null, error: null }),
      range: async () => ({
        data: [{ id: 502, name: "Liverpool", short_code: "LIV", founded: 1892, image_url: null }],
        error: null,
      }),
    };
    const client = { from: () => q, rpc: async () => ({ data: true, error: null }) };
    const service = new FootballProviderEntityService(
      { getClient: () => client } as never,
      { request: vi.fn().mockRejectedValue(new Error("plan")) } as never,
    );
    const page = await service.list("team", { page: 1, perPage: 10, query: "Liverpool" });
    expect(q.ilike).toHaveBeenCalledWith("name", "%Liverpool%");
    expect(page.data[0]).toMatchObject({ entityType: "team", id: 502 });
  });

  it("retains a complete upstream page and serves later app pages without another provider request", async () => {
    let cached: unknown = null;
    const rows = new Map<number, Record<string, unknown>>();
    const response = Array.from({ length: 89 }, (_, index) => ({
      player: { id: index + 1, name: `Player ${index + 1}` },
    }));
    const request = vi.fn().mockResolvedValue({ response, paging: { current: 1, total: 1 } });
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "store_football_catalog_page") {
        const ids = (args.p_items as typeof response).map(({ player }) => {
          const id = 1000 + player.id;
          rows.set(id, { id, display_name: player.name, image_url: null, date_of_birth: null });
          return id;
        });
        cached = {
          entity_ids: ids,
          next_page: 2,
          has_more: false,
          updated_at: new Date().toISOString(),
        };
      }
      return { data: true, error: null };
    });
    const from = vi.fn((table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: cached, error: null }),
        in: async (_key: string, ids: number[]) => ({
          data: table === "football_players" ? ids.map((id) => rows.get(id)) : [],
          error: null,
        }),
      };
      return q;
    });
    const service = new FootballProviderEntityService(
      { getClient: () => ({ from, rpc }) } as never,
      { request } as never,
    );
    const first = await service.list("player", { page: 1, perPage: 20, query: "Player" });
    const second = await service.list("player", { page: 2, perPage: 20, query: "Player" });
    const last = await service.list("player", { page: 5, perPage: 20, query: "Player" });
    expect(first.data.map((row) => row.id)).toEqual(Array.from({ length: 20 }, (_, i) => 1001 + i));
    expect(second.data[0]?.id).toBe(1021);
    expect(last.data).toHaveLength(9);
    expect(last.hasMore).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "store_football_catalog_page",
      expect.objectContaining({ p_items: response }),
    );
  });
});

it("matches recent squads by player ID and retains the catalog if squad data is unavailable", async () => {
  const rows = [1, 2, 3].map((id) => ({ id, display_name: "A. Robinson" }));
  const q = {
    select: () => q,
    not: () => q,
    order: () => q,
    range: async () => ({ data: rows }),
    in: async () => ({ data: rows }),
  };
  const rpc = vi.fn().mockResolvedValue({
    data: [
      { player_id: 2, team_name: "Fulham" },
      { player_id: 1, team_name: "Antigua GFC" },
      { player_id: 3, team_name: "   " },
    ],
  });
  const service = new FootballProviderEntityService(
    { getClient: () => ({ from: () => q, rpc }) } as never,
    {} as never,
  );
  const params = { page: 1, perPage: 3, query: null };
  const { data } = await service.list("player", params);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("football_player_recent_squads", {
    p_player_ids: [1, 2, 3],
  });
  expect(data).toMatchObject([
    { id: 1, recentSquad: "Antigua GFC" },
    { id: 2, recentSquad: "Fulham" },
    { id: 3 },
  ]);
  expect(data[2]).not.toHaveProperty("recentSquad");
  rpc.mockRejectedValueOnce(new Error("offline"));
  expect((await service.list("player", params)).data.map((row) => row.id)).toEqual([1, 2, 3]);
  const favorites = await service.getMany(
    rows.map(({ id }) => ({ entityId: id, entityType: "player" })),
    { recentSquads: true },
  );
  expect(favorites.get("player:2")).toMatchObject({ recentSquad: "Fulham" });
});
