import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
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
    or: vi.fn((_filter: string) => query),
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
  it.each(["ready", "error", "scheduled"])(
    "reads player performances independently of the lineup (%s)",
    async (mode) => {
      const row = {
        id: 7,
        api_football_id: 33,
        league: { id: 8, name: "League", image_url: null },
        name: "Home vs Away",
        home_score: 1,
        away_score: 0,
        is_live: false,
        season_id: 9,
        starts_at: "2026-09-18T00:00:00Z",
        state_id: 5,
        state_code: mode === "scheduled" ? "NS" : "FT",
        state_name: "Finished",
        length_minutes: null,
        result_info: null,
      };
      const team = { id: 12, name: "Home", short_code: null, image_url: null, founded: null };
      const player = {
        team_id: 12,
        player_id: 301,
        player: { display_name: "A. Smith" },
        statistics: [
          {
            games: { minutes: 77, rating: "7.42", number: 14 },
            goals: { total: 0, assists: 1 },
            shots: { on: 2 },
            extra: "ignored",
          },
        ],
      };
      const performance = queryResult([
        player,
        { ...player, team_id: 333, player_id: 302 },
        {
          ...player,
          player_id: 303,
          statistics: [{ games: { minutes: 0, rating: "0" }, goals: { total: 0, assists: 0 } }],
        },
        {
          ...player,
          player_id: 304,
          statistics: [
            {
              games: { minutes: 20, rating: "11" },
              goals: { total: -1, assists: null },
              shots: { on: "invalid" },
            },
          ],
        },
        { ...player, player_id: 305, statistics: [{ games: { minutes: null, rating: "0" } }] },
        { ...player, player_id: 306, statistics: [null] },
      ]);
      if (mode === "error")
        performance.then = (resolve) => resolve({ data: null, error: { code: "57014" } });
      const from = vi.fn((table: string) => {
        if (table === "football_fixtures") return queryResult(row);
        if (table === "football_fixture_participants")
          return queryResult([{ location: "home", winner: true, team }]);
        if (table === "football_fixture_player_statistics") return performance;
        return queryResult([]);
      });
      const result = await service({ from } as never).getFixture(7);
      expect(performance.eq).toHaveBeenCalledWith("fixture_id", 7);
      expect(result.lineups).toEqual([]);
      expect(result.playerStatistics).toEqual(
        mode === "ready"
          ? [
              {
                teamId: 12,
                playerId: 301,
                playerName: "A. Smith",
                jerseyNumber: 14,
                minutes: 77,
                rating: 7.42,
                goals: 0,
                assists: 1,
                shotsOnTarget: 2,
                saves: null,
              },
              {
                teamId: 12,
                playerId: 304,
                playerName: "A. Smith",
                jerseyNumber: null,
                minutes: 20,
                rating: null,
                goals: null,
                assists: null,
                shotsOnTarget: null,
                saves: null,
              },
            ]
          : [],
      );
      if (mode === "error") expect(result.dataStatus?.players?.state).toBe("error");
    },
  );
  it("keeps the same dated, unconfirmed score on the calendar, match and community", async () => {
    const now = Date.now();
    const observed = new Date(now - 35 * 60_000).toISOString();
    const row = {
      id: 7,
      api_football_id: 107,
      season_id: 9,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 0,
      away_score: 0,
      starts_at: new Date(now - 90 * 60_000).toISOString(),
      provider_last_processed_at: observed,
      is_live: true,
      state_id: 3,
      state_code: "HT",
      state_name: "Half Time",
      length_minutes: null,
      result_info: null,
      elapsed: 45,
    };
    const from = vi.fn((table: string) => {
      if (table !== "football_fixtures") return queryResult([]);
      const query = queryResult([row]);
      query.maybeSingle.mockResolvedValue({ data: row, error: null });
      return query;
    });
    const reader = service({ from } as never);
    const expected = {
      scoreObservedAt: observed,
      isLive: false,
      state: { code: null },
      homeScore: 0,
      awayScore: 0,
    };
    expect((await reader.listFixtures({})).data[0]).toMatchObject(expected);
    expect(await reader.getFixture(7)).toMatchObject({ ...expected, elapsed: null });
    expect((await reader.getFixtureSummariesByIds([7]))[0]).toMatchObject(expected);
    row.provider_last_processed_at = new Date(Date.parse(row.starts_at) - 60_000).toISOString();
    expect(await reader.getFixture(7)).not.toHaveProperty("scoreObservedAt");
    Object.assign(row, {
      state_code: "FT",
      is_live: false,
      home_score: 1,
      provider_last_processed_at: observed,
    });
    expect(await reader.getFixture(7)).not.toHaveProperty("scoreObservedAt");
    Object.assign(row, { state_code: "NS", is_live: false });
    expect(await reader.getFixture(7)).not.toHaveProperty("scoreObservedAt");
  });
  describe("shootout summaries", () => {
    const fixture = {
      id: 7,
      api_football_id: 37,
      league: { id: 8, name: "Cup", image_url: null },
      name: "United vs City",
      home_score: 1,
      away_score: 1,
      is_live: false,
      season_id: 9,
      starts_at: "2026-09-18T00:00:00Z",
      state_id: 5,
      state_code: "PEN",
      state_name: "After penalties",
      length_minutes: null,
      result_info: null,
    };
    const sides = ["home", "away"].map((location, i) => ({
      fixture_id: 7,
      location,
      winner: i === 1,
      team: {
        id: i + 1,
        name: i === 0 ? "United" : "City",
        founded: null,
        short_code: null,
        image_url: null,
      },
    }));
    const kicks = sides.map((side, i) => ({
      fixture_id: 7,
      description: "PENALTY",
      team_id: i + 1,
      location: side.location,
      goals: i === 0 ? 0 : 3,
    }));
    function setup(scores = queryResult(kicks), rows = [fixture], detail = false) {
      const from = vi.fn((table: string) => {
        if (table === "football_fixture_scores") return scores;
        if (table === "football_fixture_participants") return queryResult(sides);
        if (table === "football_fixtures") return queryResult(detail ? rows[0] : rows);
        return queryResult([]);
      });
      return { reader: service({ from } as never), from, scores };
    }
    it("reads only finished shootouts once per page and preserves the ordinary score and zero kicks", async () => {
      const { reader, from, scores } = setup(queryResult([...kicks].reverse()), [
        fixture,
        { ...fixture, id: 8, state_code: "FT" },
        { ...fixture, id: 9 },
        { ...fixture, id: 10, state_code: "P" },
      ]);
      const { data } = await reader.listFixtures({});
      expect(data[0]).toMatchObject({ homeScore: 1, awayScore: 1, shootout: { home: 0, away: 3 } });
      expect(data.slice(1).every((row) => !("shootout" in row))).toBe(true);
      expect(from.mock.calls.filter(([table]) => table === "football_fixture_scores")).toHaveLength(
        1,
      );
      expect(scores.in).toHaveBeenCalledWith("fixture_id", [7, 9]);
      expect(scores.eq).toHaveBeenCalledWith("description", "PENALTY");
    });
    it("keeps community, profile and match results aligned without another detail read", async () => {
      const { reader } = setup();
      const expected = { home: 0, away: 3 };
      expect((await reader.getFixtureSummariesByIds([7]))[0]).toHaveProperty("shootout", expected);
      const detail = setup(queryResult(kicks), [fixture], true);
      expect(await detail.reader.getFixture(7)).toHaveProperty("shootout", expected);
      expect(
        detail.from.mock.calls.filter(([table]) => table === "football_fixture_scores"),
      ).toHaveLength(1);
    });
    it("keeps results available if the optional score lookup fails or the records conflict", async () => {
      const failed = queryResult([]);
      failed.then = (resolve) => resolve({ data: null, error: { code: "57014" } });
      for (const scores of [
        failed,
        queryResult(kicks.slice(0, 1)),
        queryResult([...kicks, kicks[0]]),
        queryResult(kicks.map((row) => ({ ...row, goals: 0 }))),
        queryResult(kicks.map((row) => ({ ...row, goals: 3 - row.goals }))),
        queryResult(kicks.map((row) => ({ ...row, team_id: 8 }))),
      ]) {
        const { reader } = setup(scores);
        const [row] = (await reader.listFixtures({})).data;
        expect(row).toMatchObject({ id: 7, homeScore: 1, awayScore: 1 });
        expect(row).not.toHaveProperty("shootout");
      }
    });
    it("never looks up penalty details during play or for regular finals", async () => {
      const { reader, from } = setup(undefined, [
        { ...fixture, state_code: "P" },
        { ...fixture, id: 9, state_code: "FT" },
      ]);
      await reader.listFixtures({});
      expect(from).not.toHaveBeenCalledWith("football_fixture_scores");
    });
  });
  it("resolves an archived kickoff only with one matching competition and both ordered teams", async () => {
    const archived = {
      id: 7,
      source: "archived",
      startsAt: "2026-09-18T18:30:00.000Z",
      league: { name: "Bundesliga" },
      participants: [
        { location: "home", team: { name: "FC Bayern München" } },
        { location: "away", team: { name: "FC Union Berlin" } },
      ],
    } as const;
    const match = {
      id: 23,
      league: { name: "Bundesliga" },
      participants: [
        { location: "away", team: { name: "Union Berlin" } },
        { location: "home", team: { name: "Bayern München" } },
      ],
    };
    const reversed = {
      ...match,
      participants: match.participants.map((p) => ({
        ...p,
        location: p.location === "home" ? "away" : "home",
      })),
    };
    const rows = [match, reversed, { ...match, league: { name: "Frauen Bundesliga" } }];
    const query = queryResult(rows);
    const api = service({ from: vi.fn(() => query) } as never);
    expect(await api.findCurrentFixtureId(archived as never)).toBe(23);
    expect(query.eq).toHaveBeenCalledWith("starts_at", archived.startsAt);
    expect(query.not).toHaveBeenCalledWith("api_football_id", "is", null);
    rows.push({ ...match, id: 24 });
    expect(await api.findCurrentFixtureId(archived as never)).toBeNull();
    rows.splice(0, rows.length, reversed);
    expect(await api.findCurrentFixtureId(archived as never)).toBeNull();
  });
  it("checks the full UTC span of a Bangkok date even when the calendar was refreshed", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: ["2026-12-26"], error: null });
    const from = vi.fn((table: string) =>
      queryResult(
        table === "football_feed_status"
          ? {
              plan: "free",
              refresh_seconds: 3600,
              calendar_from: null,
              calendar_to: null,
              calendar_updated_at: new Date().toISOString(),
              issue_code: null,
            }
          : [],
      ),
    );
    const api = service({ from, rpc } as never);
    const range = { from: "2026-12-27T00:00:00+07:00", to: "2026-12-28T05:59:59+07:00" };
    expect((await api.listFixtures(range)).feed?.missingCalendarDates).toEqual(["2026-12-26"]);
    expect(rpc).toHaveBeenCalledWith("missing_football_calendar_days", {
      p_from: "2026-12-26",
      p_to: "2026-12-27",
    });
    await api.listFixtures({ ...range, liveOnly: true });
    await api.listFixtures({ ...range, status: "played" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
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
      league: { id: 8, name: "League", image_url: null, country_name: "World" },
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
      country: "Ghana",
      shortCode: null,
    });
    const result = await service({ from } as unknown as Partial<SupabaseClient>, { get }).getTeam(
      8,
    );
    expect(result.team.country).toBe("Ghana");
    expect(result.fixtures[0]?.league.country).toBe("World");
    expect(past.gte).not.toHaveBeenCalled();
    expect(past.not).not.toHaveBeenCalledWith("api_football_id", "is", null);
    expect(past.eq).toHaveBeenCalledWith("team_filter.team_id", 8);
    expect(future.eq).toHaveBeenCalledWith("team_filter.team_id", 8);
    expect(result.fixtures).toMatchObject([{ id: 7, state: { code: "FT" } }]);
  });

  it("keeps past team results with an explicit warning if only the schedule read fails", async () => {
    const broken = queryResult([]);
    broken.then = (resolve) => resolve({ data: null, error: { code: "57014" } });
    const completed = {
      id: 9,
      league: { id: 3, name: "Cup", image_url: null },
      name: "Club vs Opponent",
      season_id: 41,
      home_score: 2,
      away_score: 0,
      is_live: false,
      starts_at: "2025-02-01T00:00:00Z",
      state_id: 5,
      state_code: "FT",
      state_name: "Finished",
    };
    const sides = [queryResult([completed]), broken, queryResult([]), broken];
    const from = vi.fn((table: string) =>
      table === "football_fixtures" ? sides.shift()! : queryResult([]),
    );
    const get = vi.fn().mockResolvedValue({
      entityType: "team",
      id: 20,
      founded: null,
      imageUrl: null,
      name: "Club",
      shortCode: null,
    });
    const reader = service({ from } as unknown as Partial<SupabaseClient>, { get });
    await expect(reader.getTeam(20)).resolves.toMatchObject({
      fixturesIncomplete: true,
      fixtures: [{ id: 9, homeScore: 2, awayScore: 0 }],
    });
    await expect(reader.getTeam(20)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("keeps an official table when both fixture reads fail and avoids extra form reads", async () => {
    const season = queryResult([
      { id: 9, year: 2026, name: "2026", is_current: true, starts_on: null, ends_on: null },
    ]);
    season.maybeSingle.mockResolvedValue({ data: { standings_status: "available" }, error: null });
    const broken = queryResult([]);
    broken.then = (resolve) => resolve({ data: null, error: { code: "57014" } });
    const standings = queryResult([
      {
        team: { id: 10, name: "City", image_url: null, founded: null, short_code: null },
        position: 1,
        form: null,
        movement: null,
        points: 0,
        details: { PLAYED: 0 },
      },
    ]);
    const from = vi.fn((table: string) =>
      table === "football_seasons" ? season : table === "football_standings" ? standings : broken,
    );
    const get = vi.fn().mockResolvedValue({
      entityType: "league",
      id: 8,
      name: "League",
      type: "League",
      imageUrl: null,
      shortCode: null,
    });
    const profile = await service({ from } as unknown as Partial<SupabaseClient>, {
      get,
    }).getLeague(8, 9);
    expect(profile).toMatchObject({
      fixturesIncomplete: true,
      fixtures: [],
      standings: [{ points: 0, team: { id: 10 } }],
    });
    expect(profile.formFixtures).toBeUndefined();
    expect(broken.select).toHaveBeenCalledTimes(2);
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
      const finals = queryResult([
        {
          id: 92,
          home_score: 0,
          away_score: 1,
          starts_at: "2026-11-28T16:00:00Z",
          state_code: "FT",
          participants: [
            { location: "home", winner: false, team: { id: 2, name: "B" } },
            { location: "away", winner: true, team: { id: 1, name: "A" } },
          ],
        },
      ]);
      const requests = [fixtures, fixtures, finals];
      const from = vi.fn((table: string) =>
        table === "football_seasons"
          ? seasons
          : table === "football_standings"
            ? standings
            : requests.shift()!,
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
      expect(finals.eq).toHaveBeenCalledWith("league_id", 8);
      expect(finals.eq).toHaveBeenCalledWith("season_id", expected);
      expect(finals.in).toHaveBeenCalledWith("state_code", ["FT", "AET", "PEN"]);
      expect(finals.limit).toHaveBeenCalledWith(100);
      expect(profile.formFixtures).toMatchObject([
        {
          id: 92,
          homeScore: 0,
          awayScore: 1,
          state: { code: "FT" },
          participants: [{ team: { name: "B" } }, { team: { name: "A" } }],
        },
      ]);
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

  it.each([true, false])(
    "preserves zeros, ignores missing statistics and normalizes timestamps (failure %s)",
    async (failure) => {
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
            ? failure
              ? failed
              : queryResult(
                  [0, null, " ", "0%"].map((value, i) => ({
                    type_id: i + 1,
                    type_code: "SHOTS",
                    type_name: "Shots",
                    team_id: 12,
                    value,
                  })),
                )
            : queryResult([]),
      );
      const result = await service({ from } as unknown as Partial<SupabaseClient>).getFixture(7);
      expect(result.homeScore).toBe(1);
      expect(result.statistics.map((row) => row.value)).toEqual(failure ? [] : [0, "0%"]);
      expect(result.dataStatus).toMatchObject({
        ...(failure ? { statistics: { state: "error" } } : {}),
        events: { checkedAt: "2026-09-18T01:00:00.000Z" },
      });
    },
  );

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

  it("returns dated saved scores only when requested and no fresh live games exist", async () => {
    const now = Date.parse("2026-12-31T16:41:00Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const observed = "2026-12-31T15:56:45.545Z";
      const row = {
        id: 1,
        league: { id: 8, name: "League", image_url: null },
        name: "Home vs Away",
        home_score: 0,
        away_score: 1,
        is_live: true,
        season_id: 9,
        starts_at: "2026-12-31T15:30:00Z",
        provider_last_processed_at: observed,
        state_id: 3,
        state_code: "HT",
        state_name: "Half Time",
      };
      const fresh = queryResult([]);
      const saved = queryResult([row, { ...row, id: 2 }]);
      const next = queryResult([{ ...row, id: 2 }]);
      const fixtures = [fresh, saved, next];
      const from = vi.fn((table: string) =>
        table === "football_fixtures" ? fixtures.shift() : queryResult([]),
      );
      const reader = service({ from } as never);
      const query = { limit: 1, liveOnly: true, includeLastKnown: true };
      const first = await reader.listFixtures(query);
      expect(first.data).toMatchObject([
        {
          id: 1,
          isLive: false,
          homeScore: 0,
          awayScore: 1,
          scoreObservedAt: observed,
          state: { code: null },
        },
      ]);
      expect(first.nextCursor).toBeTruthy();
      expect(saved.eq).toHaveBeenCalledWith("is_live", true);
      expect(saved.lt).toHaveBeenCalledWith(
        "provider_last_processed_at",
        "2026-12-31T16:31:00.000Z",
      );
      expect(saved.gte).toHaveBeenCalledWith(
        "provider_last_processed_at",
        "2026-12-31T15:26:00.000Z",
      );
      expect(saved.gte).toHaveBeenCalledWith("home_score", 0);
      expect(saved.gte).toHaveBeenCalledWith("away_score", 0);
      expect(saved.lte).toHaveBeenCalledWith("starts_at", new Date(now).toISOString());
      const second = await reader.listFixtures({ ...query, cursor: first.nextCursor });
      expect(second.data[0]?.id).toBe(2);
      expect(next.lt).toHaveBeenCalledWith("provider_last_processed_at", expect.any(String));
      expect(next.or).toHaveBeenCalledWith(expect.stringContaining("id.gt.1"));
      await expect(
        reader.listFixtures({ liveOnly: true, cursor: first.nextCursor }),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      clock.mockRestore();
    }
  });
  it("never substitutes saved matches for an ordinary live-only request or a fresh page", async () => {
    const row = {
      id: 1,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 1,
      away_score: 1,
      is_live: true,
      season_id: 9,
      starts_at: new Date(Date.now() - 3600000).toISOString(),
      provider_last_processed_at: new Date().toISOString(),
      state_id: 3,
      state_code: "HT",
      state_name: "Half Time",
    };
    const rows = [queryResult([]), queryResult([row])];
    const from = vi.fn((table: string) =>
      table === "football_fixtures" ? rows.shift() : queryResult([]),
    );
    const reader = service({ from } as never);
    expect((await reader.listFixtures({ liveOnly: true })).data).toEqual([]);
    expect(
      (await reader.listFixtures({ liveOnly: true, includeLastKnown: true })).data[0],
    ).toMatchObject({ isLive: true, state: { code: "HT" } });
    expect(from.mock.calls.filter(([t]) => t === "football_fixtures")).toHaveLength(2);
    await expect(reader.listFixtures({ includeLastKnown: true })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      reader.listFixtures({ liveOnly: true, includeLastKnown: true, status: "played" }),
    ).rejects.toMatchObject({ status: 400 });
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

  it("timestamps settled-out live observations in follows and the personalized feed only when both goals are known", async () => {
    const now = Date.now();
    const row = {
      id: 1,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 0,
      away_score: 0,
      is_live: true,
      season_id: 2026,
      starts_at: new Date(now - 90 * 60_000).toISOString(),
      provider_last_processed_at: new Date(now - 30 * 60_000).toISOString(),
      state_id: 3,
      state_code: "HT",
      state_name: "Half Time",
    };
    const fixtures = [
      row,
      { ...row, id: 2, away_score: null },
      { ...row, id: 3, is_live: false, state_code: "FT" },
      { ...row, id: 4, provider_last_processed_at: new Date(now).toISOString() },
    ];
    const from = vi.fn((table: string) =>
      queryResult(table === "football_fixtures" ? fixtures : []),
    );
    const results = await service({
      from,
    } as unknown as Partial<SupabaseClient>).getFixtureSummariesByIds([1, 2, 3, 4]);
    expect(results[0]).toMatchObject({
      isLive: false,
      state: { code: null },
      scoreObservedAt: row.provider_last_processed_at,
    });
    for (const result of results.slice(1)) expect(result).not.toHaveProperty("scoreObservedAt");
  });

  it("withholds placeholder scores and stops advertising missed kickoffs without shortening live coverage", async () => {
    const now = Date.now();
    const row = (id: number, code: string, minutes: number) => ({
      id,
      api_football_id: id,
      league: { id: 8, name: "League", image_url: null },
      name: "Home vs Away",
      home_score: 0,
      away_score: 0,
      is_live: code === "ET",
      season_id: 2026,
      starts_at: new Date(now - minutes * 60_000).toISOString(),
      provider_last_processed_at: new Date(now - (code === "ET" ? 1 : 360) * 60_000).toISOString(),
      state_id: 1,
      state_code: code,
      state_name: code,
    });
    const rows = [
      row(1, "NS", 305),
      row(2, "TBD", 60),
      row(3, "NS", -20),
      row(4, "NS", 3),
      row(5, "PST", 180),
      row(6, "CANC", 10),
      row(7, "ET", 150),
      row(8, "FT", 130),
    ];
    const from = vi.fn((table: string) => queryResult(table === "football_fixtures" ? rows : []));
    const { data } = await service({ from } as unknown as Partial<SupabaseClient>).listFixtures({});
    expect(data.map((f) => f.state.code)).toEqual([
      null,
      null,
      "NS",
      "NS",
      "PST",
      "CANC",
      "ET",
      "FT",
    ]);
    for (const f of data.slice(0, 6))
      expect(f).toMatchObject({ homeScore: null, awayScore: null, isLive: false });
    expect(data[0]?.state.name).toBe("รออัปเดตผล");
    expect(data[6]).toMatchObject({ isLive: true, homeScore: 0, awayScore: 0 });
    expect(data[7]).toMatchObject({ isLive: false, homeScore: 0, awayScore: 0 });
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

  describe("player match history", () => {
    const player = {
      dateOfBirth: null,
      displayName: "Player One",
      entityType: "player" as const,
      id: 301,
      imageUrl: null,
    };
    const row = (id: number, state = "FT") => ({
      fixture_id: id,
      team_id: 101,
      team: { name: "Home" },
      fixture: {
        name: "Home vs Away",
        starts_at: new Date(Date.UTC(2025, 1, id, 17, 45)).toISOString(),
        state_code: state,
        api_football_id: 1000 + id,
      },
    });
    function history(input: {
      lineups?: unknown[];
      stats?: unknown[];
      events?: unknown[];
      failure?: string;
    }) {
      const tables = {
        football_fixture_player_statistics: queryResult(input.stats ?? []),
        football_fixture_lineups: queryResult(input.lineups ?? []),
        football_fixture_events: queryResult(input.events ?? []),
      };
      if (input.failure) {
        tables[input.failure as keyof typeof tables].then = (resolve) =>
          resolve({ data: null, error: { code: "57014" } });
      }
      const from = vi.fn((table: string) => tables[table as keyof typeof tables]);
      const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
      const reader = service({ from, rpc } as unknown as Partial<SupabaseClient>, {
        get: vi.fn().mockResolvedValue(player),
      });
      return { reader, tables };
    }

    it("merges lineup, newer statistics and event-only history by kickoff without duplicates", async () => {
      const { reader, tables } = history({
        lineups: [
          { ...row(4), type_id: 11, jersey_number: 9 },
          { ...row(3), type_id: 12, jersey_number: 7 },
          { ...row(5, "PST"), type_id: 11, jersey_number: 8 },
          {
            ...row(11),
            fixture: {
              name: "Future XI",
              starts_at: new Date(Date.now() + 86_400_000).toISOString(),
            },
          },
        ],
        stats: [
          {
            ...row(9),
            statistics: [
              {
                games: { number: 11, minutes: 75, rating: "7.42" },
                goals: { total: 0, assists: 1 },
              },
            ],
          },
          {
            ...row(4),
            statistics: [
              { games: { minutes: 90, number: 90 }, goals: { total: 1, assists: null } },
            ],
          },
        ],
        events: [
          { ...row(7), type_code: "GOAL", player_id: 301, related_player_id: 401 },
          { ...row(7), type_code: "YELLOWCARD", player_id: 301 },
          { ...row(3), type_code: "SUBSTITUTION", player_id: 302, related_player_id: 301 },
        ],
      });
      const result = await reader.getPlayer(301);
      expect(result.recentFixtures).toMatchObject([
        {
          fixtureId: 9,
          teamId: 101,
          teamName: "Home",
          fixtureName: "Home vs Away",
          jerseyNumber: 11,
          minutes: 75,
          goals: 0,
          assists: 1,
          rating: 7.42,
          startsAt: "2025-02-09T17:45:00.000Z",
        },
        { fixtureId: 7, minutes: null, goals: null, participation: "unknown" },
        { fixtureId: 4, jerseyNumber: 9, goals: 1, assists: null, participation: "starter" },
        { fixtureId: 3, jerseyNumber: 7, participation: "substitute" },
      ]);
      expect(result.fixturesIncomplete).not.toBe(true);
      for (const query of Object.values(tables)) {
        expect(query.order).toHaveBeenCalledWith("fixture(starts_at)", { ascending: false });
        expect(query.lte).toHaveBeenCalledWith("fixture.starts_at", expect.any(String));
        expect(query.limit).toHaveBeenCalled();
      }
      expect(tables.football_fixture_player_statistics.eq).toHaveBeenCalledWith("player_id", 301);
      expect(tables.football_fixture_events.or).toHaveBeenCalledWith(
        "player_id.eq.301,related_player_id.eq.301",
      );
    });

    it.each([
      { source: "API-Football", apiId: 1008, player: 302, related: 301 },
      { source: "archived", apiId: null, player: 301, related: 302 },
    ])(
      "identifies only the incoming $source player as a substitute",
      async ({ apiId, player, related }) => {
        const substitution = (id: number, playerId: number, relatedId: number) => ({
          ...row(id),
          fixture: { ...row(id).fixture, api_football_id: apiId === null ? null : apiId + id },
          type_code: "SUBSTITUTION",
          player_id: playerId,
          related_player_id: relatedId,
        });
        const { reader, tables } = history({
          events: [substitution(8, player, related), substitution(7, related, player)],
        });
        expect((await reader.getPlayer(301)).recentFixtures).toMatchObject([
          { fixtureId: 8, participation: "substitute", goals: null, assists: null },
          { fixtureId: 7, participation: "unknown", goals: null, assists: null },
        ]);
        expect(tables.football_fixture_events.select).toHaveBeenCalledWith(
          expect.stringContaining("api_football_id"),
        );
      },
    );

    it("does not count unmarked shootout kicks as individual goals in live or archived matches", async () => {
      const penalty = { type_code: "GOAL", type_name: "Penalty", player_id: 301, info: null };
      const archived = row(6, "FT_PEN");
      const { reader } = history({
        events: [
          { ...row(8, "P"), ...penalty },
          { ...row(7, "PEN"), ...penalty },
          { ...archived, fixture: { ...archived.fixture, api_football_id: null }, ...penalty },
          { ...row(5, "AET"), ...penalty },
        ],
      });
      expect((await reader.getPlayer(301)).recentFixtures).toMatchObject([
        { fixtureId: 8, goals: null },
        { fixtureId: 7, goals: null },
        { fixtureId: 6, goals: null },
        { fixtureId: 5, goals: 1 },
      ]);
    });

    it("fills missing goals and assists only from recorded scoring events, with official statistics taking priority", async () => {
      const goal = {
        ...row(8),
        type_code: "GOAL",
        type_name: "Normal Goal",
        player_id: 301,
        related_player_id: 401,
      };
      const { reader } = history({
        events: [
          goal,
          { ...goal, type_name: "Penalty" },
          { ...goal, type_name: "Missed Penalty" },
          { ...goal, player_id: 401, related_player_id: 301 },
          { ...goal, type_name: "Own Goal" },
          { ...goal, ...row(7), type_name: "Missed Penalty" },
          { ...goal, ...row(6) },
          { ...goal, ...row(5, "PEN"), type_name: "Penalty", info: "Penalty Shootout" },
        ],
        stats: [{ ...row(6), statistics: [{ goals: { total: 0, assists: 0 } }] }],
      });
      expect((await reader.getPlayer(301)).recentFixtures).toMatchObject([
        { fixtureId: 8, goals: 2, assists: 1 },
        { fixtureId: 7, goals: null, assists: null },
        { fixtureId: 6, goals: 0, assists: 0 },
        { fixtureId: 5, goals: null, assists: null },
      ]);
    });

    it("distinguishes unused substitutes from live bench listings and absent player data", async () => {
      const { reader } = history({
        lineups: [8, 7, 6, 5].map((id) => ({
          ...row(id, id === 7 ? "HT" : "FT"),
          type_id: 12,
          jersey_number: 8,
        })),
        stats: [
          { ...row(8), statistics: [{ games: { minutes: 0, rating: "0" }, goals: { total: 0 } }] },
          { ...row(7, "HT"), statistics: [{ games: { minutes: 0, rating: null } }] },
          { ...row(5), statistics: [{ games: { minutes: 12, rating: "N/A", substitute: false } }] },
        ],
      });
      const result = await reader.getPlayer(301);
      expect(result.recentFixtures).toMatchObject([
        {
          fixtureId: 8,
          participation: "unused",
          minutes: 0,
          rating: null,
          goals: null,
          assists: null,
        },
        { fixtureId: 7, participation: "unknown", minutes: 0 },
        { fixtureId: 6, participation: "unknown", minutes: null },
        { fixtureId: 5, participation: "substitute", minutes: 12, rating: null },
      ]);
    });

    it("keeps a late reserve's contribution even when the provider rounds minutes to zero", async () => {
      const { reader } = history({
        lineups: [9, 8, 7].map((id) => ({ ...row(id), type_id: 12 })),
        stats: [
          { ...row(9), statistics: [{ games: { minutes: 0 }, goals: { total: 0, assists: 1 } }] },
          { ...row(8), statistics: [{ games: { minutes: 0 }, goals: { saves: 1 } }] },
          { ...row(7), statistics: [{ games: { minutes: 0 }, shots: { on: 1 } }] },
        ],
      });
      expect((await reader.getPlayer(301)).recentFixtures).toMatchObject([
        { fixtureId: 9, participation: "substitute", minutes: 0, goals: 0, assists: 1 },
        { fixtureId: 8, participation: "substitute", minutes: 0 },
        { fixtureId: 7, participation: "substitute", minutes: 0 },
      ]);
    });

    it("retains explicit zeroes for a player who played and never assigns an opposing club from an own goal", async () => {
      const { reader } = history({
        lineups: [{ ...row(9), type_id: 11, jersey_number: 6 }],
        stats: [
          {
            ...row(9),
            statistics: [{ games: { minutes: 90, rating: "0" }, goals: { total: 0, assists: 0 } }],
          },
          { ...row(6), team_id: 104, statistics: [{ games: { minutes: 90, rating: "7.0" } }] },
        ],
        events: [
          { ...row(6), type_code: "GOAL", type_name: "Own Goal", player_id: 301 },
          { ...row(7), type_code: "GOAL", type_name: "Own Goal", player_id: 301 },
        ],
      });
      await expect(reader.getPlayer(301)).resolves.toMatchObject({
        recentFixtures: [
          { fixtureId: 9, rating: 0, goals: 0, assists: 0 },
          { fixtureId: 6, teamId: 104, rating: 7 },
        ],
      });
    });

    it("keeps the latest ten real matches when another source failed and reports incomplete coverage", async () => {
      const { reader } = history({
        failure: "football_fixture_lineups",
        stats: Array.from({ length: 12 }, (_, index) => ({
          ...row(1 + index),
          statistics: [{ games: { minutes: 90 }, goals: { total: 0 } }],
        })),
      });
      const result = await reader.getPlayer(301);
      expect(result.fixturesIncomplete).toBe(true);
      expect(result.recentFixtures.map((match) => match.fixtureId)).toEqual([
        12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
      ]);
    });

    it("never presents a failed player history read as a successful empty list", async () => {
      const { reader } = history({ failure: "football_fixture_player_statistics" });
      await expect(reader.getPlayer(301)).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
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
