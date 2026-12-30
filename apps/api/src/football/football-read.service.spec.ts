import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { SupabasePublicService } from "../auth/supabase-public.service";
import type { FootballProviderEntityService } from "./football-provider-entity.service";
import { FootballReadService } from "./football-read.service";

function queryResult(data: unknown) {
  const query = {
    eq: vi.fn((_column: string, _value: unknown) => query),
    not: vi.fn(() => query),
    gte: vi.fn(() => query),
    in: vi.fn(() => query),
    limit: vi.fn(() => query),
    lte: vi.fn(() => query),
    lt: vi.fn(() => query),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
    or: vi.fn(() => query),
    order: vi.fn((_column: string, _options?: unknown) => query),
    select: vi.fn(() => query),
    then: (resolve: (value: unknown) => unknown) => resolve({ data, error: null }),
  };
  return query;
}

function service(
  client: Partial<SupabaseClient>,
  entities: Partial<FootballProviderEntityService> = {},
) {
  const publicClient = { getClient: () => client as SupabaseClient } as SupabasePublicService;
  return new FootballReadService(publicClient, entities as FootballProviderEntityService);
}

describe("FootballReadService", () => {
  it.each(["HT", "INPLAY_1ST_HALF", "NS", "TBD"])(
    "does not present archived %s snapshots as current games",
    async (code) => {
      const row = {
        id: 7,
        api_football_id: null,
        league: { id: 8, name: "League", image_url: null },
        name: "Home vs Away",
        home_score: 1,
        away_score: 0,
        is_live: false,
        season_id: 9,
        starts_at: new Date(Date.now() - 8 * 86400_000).toISOString(),
        state_id: 3,
        state_code: code,
        state_name: code,
        length_minutes: null,
        result_info: null,
        elapsed: 45,
      };
      const from = vi.fn((table: string) => queryResult(table === "football_fixtures" ? row : []));
      const result = await service({ from } as unknown as Partial<SupabaseClient>).getFixture(7);
      expect(result).toMatchObject({
        source: "archived",
        isLive: false,
        elapsed: null,
        state: { code: null, name: "รออัปเดตผล" },
        homeScore: 1,
        awayScore: 0,
      });
    },
  );

  it("shows the latest recorded fixtures on a dormant team even outside the calendar window", async () => {
    const row = {
      id: 7,
      api_football_id: null,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 1,
      away_score: 0,
      is_live: false,
      season_id: 9,
      starts_at: new Date(Date.now() - 200 * 86400_000).toISOString(),
      state_id: 5,
      state_code: "FT",
      state_name: "Finished",
    };
    const past = queryResult([row]),
      future = queryResult([]);
    const source = [past, future];
    const from = vi.fn((table: string) =>
      table === "football_fixtures" ? source.shift()! : queryResult([]),
    );
    const get = vi.fn().mockResolvedValue({
      entityType: "team",
      id: 8,
      founded: null,
      imageUrl: null,
      name: "Home",
      shortCode: null,
    });
    const result = await service({ from } as unknown as Partial<SupabaseClient>, { get }).getTeam(
      8,
    );
    expect(past.gte).not.toHaveBeenCalled();
    expect(past.not).not.toHaveBeenCalledWith("api_football_id", "is", null);
    expect(past.eq).toHaveBeenCalledWith("team_filter.team_id", 8);
    expect(future.eq).toHaveBeenCalledWith("team_filter.team_id", 8);
    expect(result.fixtures).toMatchObject([{ id: 7, state: { code: "FT" } }]);
  });

  it("preserves the league and fixture list when just the standings query fails", async () => {
    const season = queryResult([
      {
        id: 9,
        year: null,
        name: "2025",
        starts_on: null,
        ends_on: null,
        is_current: false,
      },
    ]);
    const broken = queryResult([]);
    broken.then = (resolve) => resolve({ data: null, error: { code: "57014" } });
    const from = vi.fn((table: string) =>
      table === "football_seasons"
        ? season
        : table === "football_standings"
          ? broken
          : queryResult([]),
    );
    const get = vi.fn().mockResolvedValue({
      entityType: "league",
      id: 8,
      imageUrl: null,
      name: "League",
      shortCode: null,
      type: "League",
    });
    const result = await service({ from } as unknown as Partial<SupabaseClient>, { get }).getLeague(
      8,
    );
    expect(season.not).not.toHaveBeenCalledWith("year", "is", null);
    expect(result).toMatchObject({
      league: { id: 8 },
      season: { id: 9 },
      fixtures: [],
      standings: [],
      standingsStatus: { state: "error" },
    });
  });

  it.each([
    [undefined, 16],
    [17, 17],
  ] as const)(
    "keeps season options newest first and scopes both fixtures and standings to selection %s",
    async (requested, expected) => {
      const seasons = queryResult([
        {
          id: 17,
          name: "2026",
          year: 2026,
          starts_on: "2026-09-01",
          ends_on: null,
          is_current: false,
        },
        {
          id: 16,
          name: "2025",
          year: 2025,
          starts_on: "2025-09-01",
          ends_on: null,
          is_current: true,
        },
      ]);
      seasons.maybeSingle.mockResolvedValue({ data: { standings_status: "pending" }, error: null });
      const standings = queryResult([]);
      const fixtures = queryResult([]);
      const from = vi.fn((table: string) =>
        table === "football_seasons"
          ? seasons
          : table === "football_standings"
            ? standings
            : fixtures,
      );
      const get = vi.fn().mockResolvedValue({
        entityType: "league",
        id: 8,
        imageUrl: null,
        name: "League",
        shortCode: null,
        type: "League",
      });
      const profile = await service({ from } as unknown as Partial<SupabaseClient>, {
        get,
      }).getLeague(8, requested);
      expect(profile).toMatchObject({
        season: { id: expected },
        seasons: [{ id: 17 }, { id: 16 }],
      });
      expect(seasons.order).toHaveBeenCalledWith("year", { ascending: false, nullsFirst: false });
      expect(standings.eq).toHaveBeenCalledWith("season_id", expected);
      expect(fixtures.eq.mock.calls.filter(([column]) => column === "season_id")).toEqual([
        ["season_id", expected],
        ["season_id", expected],
      ]);
    },
  );

  it("rejects a season from another league instead of falling back to the default table", async () => {
    const seasons = queryResult([]);
    seasons.maybeSingle.mockResolvedValue({ data: null, error: null });
    const from = vi.fn((table: string) =>
      table === "football_seasons" ? seasons : queryResult([]),
    );
    const get = vi.fn().mockResolvedValue({
      entityType: "league",
      id: 8,
      imageUrl: null,
      name: "League",
      shortCode: null,
      type: "League",
    });
    const reader = service({ from } as unknown as Partial<SupabaseClient>, { get });
    await expect(reader.getLeague(8, 99)).rejects.toBeInstanceOf(NotFoundException);
    expect(from).not.toHaveBeenCalledWith("football_fixtures");
    await expect(reader.getStandings(8, 99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("distinguishes unsupported competition coverage from a pending data refresh", async () => {
    const from = vi.fn((table: string) =>
      queryResult(
        table === "football_seasons"
          ? {
              coverage: { standings: false },
              standings_status: "pending",
              standings_checked_at: null,
            }
          : [],
      ),
    );
    await expect(
      service({ from } as unknown as Partial<SupabaseClient>).getStandings(8, 9),
    ).resolves.toMatchObject({ availability: { state: "unsupported" }, data: [] });
  });

  it("keeps the match readable when optional statistics fail and normalizes database timestamps", async () => {
    const row = {
      id: 7,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 1,
      away_score: 0,
      is_live: false,
      season_id: 9,
      starts_at: "2026-09-18T00:00:00Z",
      state_id: 5,
      state_code: "FT",
      state_name: "Finished",
      length_minutes: null,
      result_info: null,
      data_status: { events: { state: "available", checkedAt: "2026-09-18T01:00:00+00:00" } },
    };
    const failed = queryResult([]);
    failed.then = (resolve) => resolve({ data: null, error: { code: "57014" } });
    const from = vi.fn((table: string) =>
      table === "football_fixtures"
        ? queryResult(row)
        : table === "football_fixture_statistics"
          ? failed
          : queryResult([]),
    );
    const result = await service({ from } as unknown as Partial<SupabaseClient>).getFixture(7);
    expect(result.homeScore).toBe(1);
    expect(result.statistics).toEqual([]);
    expect(result.dataStatus).toMatchObject({
      statistics: { state: "error" },
      events: { checkedAt: "2026-09-18T01:00:00.000Z" },
    });
  });

  it("filters teams through an indexed relation without loading every historical fixture ID", async () => {
    const fixtureQuery = queryResult([]);
    const from = vi.fn(() => fixtureQuery);

    await service({ from } as unknown as Partial<SupabaseClient>).listFixtures({
      limit: 10,
      teamId: 9,
    });

    expect(from).toHaveBeenCalledTimes(2);
    expect(from).toHaveBeenCalledWith("football_fixtures");
    expect(fixtureQuery.select).toHaveBeenCalledWith(expect.stringContaining("team_filter"));
    expect(fixtureQuery.eq).toHaveBeenCalledWith("team_filter.team_id", 9);
  });

  it("applies the live-only filter at the database query", async () => {
    const fixtureQuery = queryResult([]);
    const from = vi.fn(() => fixtureQuery);

    await service({ from } as unknown as Partial<SupabaseClient>).listFixtures({
      limit: 10,
      liveOnly: true,
    });

    expect(fixtureQuery.eq).toHaveBeenCalledWith("is_live", true);
    expect(fixtureQuery.gte).toHaveBeenCalledWith("provider_last_processed_at", expect.any(String));
  });

  it("does not claim that a stale half-time score is still live or invent a final score", async () => {
    const fixture = {
      id: 1,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 2,
      away_score: 1,
      is_live: true,
      season_id: 2026,
      starts_at: new Date(Date.now() - 7 * 86400_000).toISOString(),
      provider_last_processed_at: new Date(Date.now() - 7 * 86400_000).toISOString(),
      state_id: 3,
      state_code: "HT",
      state_name: "Half Time",
    };
    const from = vi.fn((table: string) =>
      queryResult(table === "football_fixtures" ? [fixture] : []),
    );
    const result = await service({ from } as unknown as Partial<SupabaseClient>).listFixtures({});
    expect(result.data[0]).toMatchObject({
      isLive: false,
      state: { code: null, name: "รออัปเดตผล" },
      homeScore: 2,
      awayScore: 1,
    });
  });

  it("finds played results with two scores, skipping awarded games and walkovers", async () => {
    const query = queryResult([]);
    const from = vi.fn(() => query);
    const reader = service({ from } as unknown as Partial<SupabaseClient>);
    await reader.listFixtures({ status: "played", order: "desc", limit: 1 });
    expect(query.in).toHaveBeenCalledWith("state_code", ["FT", "AET", "PEN"]);
    expect(query.gte).toHaveBeenCalledWith("home_score", 0);
    expect(query.gte).toHaveBeenCalledWith("away_score", 0);
  });

  it("filters final and upcoming states before applying the page limit", async () => {
    const query = queryResult([]);
    const from = vi.fn(() => query);
    const reader = service({ from } as unknown as Partial<SupabaseClient>);
    await reader.listFixtures({ status: "finished" });
    expect(query.in).toHaveBeenCalledWith("state_code", ["FT", "AET", "PEN", "AWD", "WO"]);
    await reader.listFixtures({ status: "upcoming" });
    expect(query.in).toHaveBeenCalledWith("state_code", ["NS", "TBD"]);
    await expect(reader.listFixtures({ status: "wrong" })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("returns stage and round labels and tolerates older rows without names", async () => {
    const base = {
      id: 1,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: null,
      away_score: null,
      is_live: false,
      season_id: 2026,
      starts_at: "2026-09-17T12:00:00Z",
      state_id: 1,
      state_code: "NS",
      state_name: "Not Started",
      stage_id: 12,
      round_id: 34,
    };
    const fixtureQuery = queryResult([
      { ...base, stage_name: "League Stage", round_name: "2" },
      { ...base, id: 2 },
    ]);
    const from = vi.fn((table: string) =>
      table === "football_fixtures" ? fixtureQuery : queryResult([]),
    );
    const result = await service({ from } as unknown as Partial<SupabaseClient>).listFixtures({});
    expect(result.data[0]).toMatchObject({
      stage: { id: 12, name: "League Stage" },
      round: { id: 34, name: "2" },
    });
    expect(result.data[1]).toMatchObject({
      stage: { id: 12, name: null },
      round: null,
    });
  });

  it("rejects fixture windows large enough to create an unbounded public query", async () => {
    await expect(
      service({}).listFixtures({
        from: "2025-01-01T00:00:00.000Z",
        to: "2026-08-16T00:00:00.000Z",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("loads player appearances from the chronological database RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          fixture_id: 9002,
          fixture_name: "Future starting XI",
          jersey_number: 7,
          starts_at: new Date(Date.now() + 86400_000).toISOString(),
          team_id: 102,
        },
        {
          fixture_id: 9001,
          fixture_name: "Home vs Away",
          jersey_number: 9,
          starts_at: "2026-08-16T19:00:00.000Z",
          team_id: 101,
        },
      ],
      error: null,
    });

    const get = vi.fn().mockResolvedValue({
      dateOfBirth: null,
      displayName: "Player One",
      entityType: "player",
      id: 301,
      imageUrl: null,
    });
    const result = await service({ rpc } as unknown as Partial<SupabaseClient>, { get }).getPlayer(
      301,
    );

    expect(get).toHaveBeenCalledWith("player", 301);
    expect(rpc).toHaveBeenCalledWith("get_football_player_recent_fixtures", {
      p_limit: 50,
      p_player_id: 301,
    });
    expect(result.recentFixtures[0]).toMatchObject({
      fixtureId: 9001,
      startsAt: "2026-08-16T19:00:00.000Z",
    });
  });

  it("uses stored player statistics when the league has no published lineup", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    const statistics = queryResult([
      {
        fixture_id: 37,
        team_id: 101,
        statistics: [{ games: { number: 11, minutes: 75 } }],
        fixture: { name: "Home vs Away", starts_at: "2025-02-09T17:45:00+00:00" },
      },
    ]);
    const from = vi.fn(() => statistics);
    const get = vi.fn().mockResolvedValue({
      entityType: "player",
      displayName: "Player",
      dateOfBirth: null,
      imageUrl: null,
      id: 301,
    });
    const result = await service({ rpc, from } as unknown as Partial<SupabaseClient>, {
      get,
    }).getPlayer(301);
    expect(from).toHaveBeenCalledWith("football_fixture_player_statistics");
    expect(statistics.eq).toHaveBeenCalledWith("player_id", 301);
    expect(statistics.order).toHaveBeenCalledWith("fixture(starts_at)", { ascending: false });
    expect(result.recentFixtures).toEqual([
      {
        fixtureId: 37,
        teamId: 101,
        fixtureName: "Home vs Away",
        jerseyNumber: 11,
        startsAt: "2025-02-09T17:45:00.000Z",
      },
    ]);
  });

  it("preserves rank and group order and normalizes numeric values in stored tables", async () => {
    const rows = queryResult([
      {
        team: { id: 1, name: "Team", founded: null, short_code: null, image_url: null },
        group_name: "Group B",
        form: "WL",
        points: 3,
        position: 2,
        movement: "same",
        details: { PLAYED: "2", GOAL_DIFFERENCE: -2, WON: 1, LOST: null },
      },
    ]);
    const from = vi.fn((table: string) =>
      table === "football_standings"
        ? rows
        : queryResult({
            standings_status: "available",
            standings_checked_at: "2025-02-09T10:30:00+00:00",
          }),
    );
    const result = await service({ from } as unknown as Partial<SupabaseClient>).getStandings(8, 9);
    expect(rows.order.mock.calls.map((call) => call[0])).toEqual([
      "group_id",
      "position",
      "team_id",
    ]);
    expect(result.data[0]).toMatchObject({
      groupName: "Group B",
      details: { PLAYED: 2, GOAL_DIFFERENCE: -2, WON: 1, LOST: null },
    });
  });

  it("uses the team identity and fetches both recent and upcoming fixtures", async () => {
    const fixtureQuery = queryResult([]);
    const from = vi.fn(() => fixtureQuery);
    const get = vi.fn().mockResolvedValue({
      entityType: "team",
      founded: 1892,
      id: 8,
      imageUrl: null,
      name: "Liverpool",
      shortCode: "LIV",
    });

    const result = await service({ from } as unknown as Partial<SupabaseClient>, { get }).getTeam(
      8,
    );

    expect(get).toHaveBeenCalledWith("team", 8);
    expect(fixtureQuery.order).toHaveBeenCalledWith("starts_at", { ascending: true });
    expect(fixtureQuery.order).toHaveBeenCalledWith("starts_at", { ascending: false });
    expect(result).toMatchObject({
      fixtures: [],
      team: { id: 8, name: "Liverpool", shortCode: "LIV" },
    });
  });
});
