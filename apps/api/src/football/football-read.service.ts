import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  footballFixtureDetailSchema,
  footballFeedStatusSchema,
  footballFixturePageSchema,
  footballLeagueProfileSchema,
  leagueFormFixtureSchema,
  footballPlayerProfileSchema,
  footballStandingsSchema,
  footballTeamProfileSchema,
  type FootballFixtureSummary,
} from "@goal-app/contracts";
import { z } from "zod";

import { SupabasePublicService } from "../auth/supabase-public.service";
import { FootballProviderEntityService } from "./football-provider-entity.service";
import { liveStatusCodes } from "./provider/api-football.schemas";

// If provider access stops, the persisted is_live flag can outlive the match.
// Stale rows remain available as last-known scores, without a fabricated final result.
const liveObservationTtlMs = 10 * 60_000;
// Cover an hourly scan and a small allowance for queue latency.
const lastKnownTtlMs = 75 * 60_000;
const liveKickoffTtlMs = 6 * 3600_000;
// Allow a short kickoff delay without advertising a stale schedule for hours.
const kickoffGraceMs = 10 * 60_000;

const listQuerySchema = z.object({
  cursor: z.string().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  leagueId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  includeLastKnown: z.boolean().optional(),
  liveOnly: z
    .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
    .optional(),
  order: z.enum(["asc", "desc"]).default("asc"),
  status: z.enum(["upcoming", "finished", "played"]).optional(),
  teamId: z.coerce.number().int().positive().optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

const cursorSchema = z.object({
  saved: z.literal(true).optional(),
  id: z.number().int().positive(),
  order: z.enum(["asc", "desc"]),
  startsAt: z.iso.datetime(),
});
type DataRow = Record<string, unknown>;
type PlayerHistoryRow = {
  fixture_id: number;
  team_id: number;
  fixture: {
    name: string;
    starts_at: string;
    state_code: string | null;
    api_football_id: number | null;
  };
  team: { name: string } | null;
  type_id?: number;
  jersey_number?: number | null;
  type_code?: string;
  type_name?: string;
  player_id?: number | null;
  info?: string | null;
  related_player_id?: number | null;
  statistics?: PlayerStats[];
};

type PlayerStats = {
  games?: { minutes?: number; rating?: string | number; number?: number };
  goals?: { total?: number; assists?: number; saves?: number };
  shots?: { on?: number };
};

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function playerNumbers(stats?: PlayerStats) {
  const minutes = count(stats?.games?.minutes);
  const raw = stats?.games?.rating;
  const score = typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
  return {
    minutes,
    goals: count(stats?.goals?.total),
    assists: count(stats?.goals?.assists),
    rating:
      typeof score === "number" && score >= 0 && score <= 10 && !(score === 0 && !minutes)
        ? score
        : null,
  };
}

function playerPerformances(
  rows: DataRow[],
  summary: FootballFixtureSummary,
  stateCode: string | null,
) {
  if (
    ["NS", "TBD", "PST", "CANC", "WO", "AWD"].includes(stateCode ?? "") ||
    Date.parse(summary.startsAt) > Date.now()
  )
    return [];
  const teams = new Set(summary.participants.map(({ team }) => team.id));
  return rows.flatMap((row) => {
    const teamId = count(row.team_id);
    const playerId = count(row.player_id);
    const name = (row.player as DataRow | null)?.display_name;
    if (!teamId || !teams.has(teamId) || !playerId || typeof name !== "string" || !name.trim())
      return [];
    const stats: PlayerStats | undefined = Array.isArray(row.statistics)
      ? row.statistics[0]
      : undefined;
    if (!stats) return [];
    const numbers = playerNumbers(stats);
    const saves = count(stats.goals?.saves);
    const shotsOnTarget = count(stats.shots?.on);
    // Bench placeholders are not evidence of a performance.
    if (
      !numbers.minutes &&
      !numbers.rating &&
      !numbers.goals &&
      !numbers.assists &&
      !saves &&
      !shotsOnTarget
    )
      return [];
    return [
      {
        teamId,
        playerId,
        playerName: name.trim(),
        jerseyNumber: count(stats.games?.number),
        ...numbers,
        saves,
        shotsOnTarget,
      },
    ];
  });
}

function playerHistory(playerId: number, sources: PlayerHistoryRow[][], now: number) {
  const matches = new Map<
    number,
    {
      row: PlayerHistoryRow;
      lineup?: PlayerHistoryRow;
      stats?: NonNullable<PlayerHistoryRow["statistics"]>[number];
      subbedOn?: boolean;
      eventGoals?: number;
      eventAssists?: number;
    }
  >();
  // Authoritative squad and statistics rows take precedence over event data.
  for (const row of sources.flat()) {
    if (!row.team_id || !row.fixture || Date.parse(row.fixture.starts_at) > now) continue;
    if (["NS", "TBD", "PST", "CANC", "WO", "AWD"].includes(row.fixture.state_code ?? "")) continue;
    // An own goal is credited to the opposing team. Its event alone cannot
    // establish the player's team for the match.
    if (row.type_name?.toLowerCase() === "own goal") continue;
    if (!matches.has(row.fixture_id)) matches.set(row.fixture_id, { row });
    const game = matches.get(row.fixture_id)!;
    if (game.row.team_id !== row.team_id) continue;
    if (row.type_id !== undefined) game.lineup = row;
    if (Array.isArray(row.statistics)) game.stats = row.statistics[0];
    if (row.type_code === "SUBSTITUTION") {
      // Archived records use the inverse substitution order.
      const incoming = row.fixture.api_football_id === null ? row.player_id : row.related_player_id;
      if (incoming === playerId) game.subbedOn = true;
    }
    // The event feed labels misses as GOAL, too. Only use explicit scoring plays
    // to fill absent totals, never infer a zero from a missing event.
    if (
      row.type_code === "GOAL" &&
      (row.type_name === "Normal Goal" ||
        (row.type_name === "Penalty" &&
          !/shoot[- ]?out/i.test(row.info ?? "") &&
          !["P", "PEN", "FT_PEN"].includes(row.fixture.state_code ?? "")))
    ) {
      if (row.player_id === playerId) game.eventGoals = (game.eventGoals ?? 0) + 1;
      if (row.type_name === "Normal Goal" && row.related_player_id === playerId)
        game.eventAssists = (game.eventAssists ?? 0) + 1;
    }
  }
  return [...matches.values()]
    .sort(
      (a, b) =>
        Date.parse(b.row.fixture.starts_at) - Date.parse(a.row.fixture.starts_at) ||
        b.row.fixture_id - a.row.fixture_id,
    )
    .slice(0, 10)
    .map(({ row, stats, lineup, subbedOn, eventGoals, eventAssists }) => {
      const { minutes, rating, goals, assists } = playerNumbers(stats);
      const bench = lineup?.type_id === 12;
      const finished = ["FT", "AET", "PEN", "FT_PEN"].includes(row.fixture.state_code ?? "");
      // A stoppage-time appearance can be rounded to zero minutes.
      const contributed = Boolean(
        minutes ||
        goals ||
        assists ||
        eventGoals ||
        eventAssists ||
        count(stats?.goals?.saves) ||
        count(stats?.shots?.on),
      );
      const participation =
        lineup?.type_id === 11
          ? "starter"
          : subbedOn || (bench && contributed)
            ? "substitute"
            : bench && minutes === 0 && finished
              ? "unused"
              : "unknown";
      const unused = participation === "unused";
      return {
        fixtureId: row.fixture_id,
        fixtureName: row.fixture.name,
        jerseyNumber: lineup?.jersey_number ?? count(stats?.games?.number),
        startsAt: new Date(row.fixture.starts_at).toISOString(),
        teamId: row.team_id,
        teamName: row.team?.name ?? null,
        minutes,
        goals: unused ? null : (goals ?? eventGoals ?? null),
        assists: unused ? null : (assists ?? eventAssists ?? null),
        rating: unused ? null : rating,
        participation,
      };
    });
}

@Injectable()
export class FootballReadService {
  private readonly logger = new Logger(FootballReadService.name);

  constructor(
    @Inject(SupabasePublicService) private readonly supabase: SupabasePublicService,
    @Inject(FootballProviderEntityService)
    private readonly entities: FootballProviderEntityService,
  ) {}

  async listFixtures(input: unknown) {
    const parsed = listQuerySchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException("Invalid fixture filters");
    const now = Date.now();
    const from = parsed.data.from ?? new Date(now - 12 * 60 * 60 * 1000).toISOString();
    const to = parsed.data.to ?? new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();
    if (new Date(from) > new Date(to)) throw new BadRequestException("from must be before to");
    if (new Date(to).getTime() - new Date(from).getTime() > 366 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException("Fixture range cannot exceed 366 days");
    }

    const selection: string = parsed.data.teamId
      ? "*, league:football_leagues!inner(*), team_filter:football_fixture_participants!inner(team_id)"
      : "*, league:football_leagues!inner(*)";
    const cursor = parsed.data.cursor ? this.decodeCursor(parsed.data.cursor) : null;
    if (cursor && cursor.order !== parsed.data.order)
      throw new BadRequestException("Fixture cursor does not match requested order");
    if (
      (parsed.data.includeLastKnown && (!parsed.data.liveOnly || parsed.data.status)) ||
      (cursor?.saved && !parsed.data.includeLastKnown)
    )
      throw new BadRequestException("Invalid saved score filters");
    const fixtures = (saved: boolean) => {
      let query = this.supabase
        .getClient()
        .from("football_fixtures")
        .select(selection)
        .not("api_football_id", "is", null)
        .gte("starts_at", from)
        .lte("starts_at", to)
        .order("starts_at", { ascending: parsed.data.order === "asc" })
        .order("id", { ascending: parsed.data.order === "asc" })
        .limit(parsed.data.limit + 1);
      if (parsed.data.leagueId) query = query.eq("league_id", parsed.data.leagueId);
      if (parsed.data.liveOnly) {
        query = query
          .eq("is_live", true)
          .gte("starts_at", new Date(now - liveKickoffTtlMs).toISOString())
          .lte("starts_at", new Date(now).toISOString());
        const cutoff = new Date(now - liveObservationTtlMs).toISOString();
        query = saved
          ? query
              .lt("provider_last_processed_at", cutoff)
              .gte("provider_last_processed_at", new Date(now - lastKnownTtlMs).toISOString())
              .in("state_code", [...liveStatusCodes])
              .gte("home_score", 0)
              .gte("away_score", 0)
          : query.gte("provider_last_processed_at", cutoff);
      }
      if (parsed.data.status === "upcoming") {
        query = query.in("state_code", ["NS", "TBD"]).gte("starts_at", new Date(now).toISOString());
      }
      if (parsed.data.status === "finished")
        query = query.in("state_code", ["FT", "AET", "PEN", "AWD", "WO"]);
      if (parsed.data.status === "played") {
        query = query.in("state_code", ["FT", "AET", "PEN"]);
        query = query.gte("home_score", 0).gte("away_score", 0);
      }
      if (parsed.data.teamId) query = query.eq("team_filter.team_id", parsed.data.teamId);
      if (cursor) {
        const comparison = parsed.data.order === "asc" ? "gt" : "lt";
        query = query.or(
          `starts_at.${comparison}.${cursor.startsAt},and(starts_at.eq.${cursor.startsAt},id.${comparison}.${cursor.id})`,
        );
      }

      return query;
    };
    // Never replace a fresh page or the end of a live cursor with stale rows.
    // Keep saved pagination separate and subject to the same scope and age bounds.
    let saved = cursor?.saved === true;
    let result = await fixtures(saved);
    if (!result.error && !result.data?.length && !cursor && parsed.data.includeLastKnown) {
      saved = true;
      result = await fixtures(true);
    }
    const { data, error } = result;
    if (error) this.unavailable(error);
    const rows = (data ?? []) as unknown as DataRow[];
    const hasMore = rows.length > parsed.data.limit;
    const pageRows = rows.slice(0, parsed.data.limit);
    const [summaries, feed] = await Promise.all([
      this.summariesFor(pageRows, now),
      this.feedStatus(
        parsed.data.liveOnly || parsed.data.status === "played" ? undefined : { from, to },
      ),
    ]);
    const last = summaries.at(-1);
    return footballFixturePageSchema.parse({
      feed,
      data: summaries,
      nextCursor:
        hasMore && last
          ? this.encodeCursor(last.startsAt, last.id, parsed.data.order, saved)
          : null,
    });
  }

  private async feedStatus(range?: { from: string; to: string }) {
    const { data, error } = await this.supabase
      .getClient()
      .from("football_feed_status")
      .select("*")
      .eq("id", true)
      .maybeSingle();
    if (error || !data) return null;
    const iso = (value: string | null) => (value ? new Date(value).toISOString() : null);
    const parsed = footballFeedStatusSchema.safeParse({
      plan: data.plan,
      refreshSeconds: data.refresh_seconds,
      calendarFrom: data.calendar_from,
      calendarTo: data.calendar_to,
      calendarUpdatedAt: iso(data.calendar_updated_at),
      liveUpdatedAt: iso(data.live_updated_at),
      issueCode: data.issue_code,
    });
    if (!parsed.success) return null;
    if (range) {
      const p_from = new Date(range.from).toISOString().slice(0, 10);
      const p_to = new Date(range.to).toISOString().slice(0, 10);
      if (Date.parse(p_to) - Date.parse(p_from) <= 62 * 86_400_000) {
        const missing = await this.supabase
          .getClient()
          .rpc("missing_football_calendar_days", { p_from, p_to });
        if (missing.error || !Array.isArray(missing.data)) parsed.data.issueCode ??= "sync";
        else parsed.data.missingCalendarDates = missing.data;
      }
    }
    return parsed.data;
  }

  // Old bookmarks can refer to the same kickoff under a retired provider ID.
  // Never infer an identity from a name alone, swap sides, or choose among ties.
  async findCurrentFixtureId(archived: FootballFixtureSummary): Promise<number | null> {
    const { data, error } = await this.supabase
      .getClient()
      .from("football_fixtures")
      .select(
        "id,league:football_leagues!inner(name),participants:football_fixture_participants(location,team:football_teams!inner(name))",
      )
      .not("api_football_id", "is", null)
      .eq("starts_at", archived.startsAt)
      .limit(501);
    if (error || !data || data.length > 500) return null;
    type Side = { location: string; team: { name: string } };
    const key = (sides: Side[], location: string) => {
      const team = sides.find((s) => s.location === location)?.team.name;
      return team
        ?.trim()
        .toLowerCase()
        .replace(/^fc\s+/, "");
    };
    const home = key(archived.participants, "home"),
      away = key(archived.participants, "away");
    if (!home || !away || home === away) return null;
    const candidates = data as unknown as {
      id: number;
      league: { name: string };
      participants: Side[];
    }[];
    const matches = candidates.filter(
      (row) =>
        row.league.name.toLowerCase() === archived.league.name.toLowerCase() &&
        row.participants.length === 2 &&
        key(row.participants, "home") === home &&
        key(row.participants, "away") === away,
    );
    return matches.length === 1 ? Number(matches[0]!.id) : null;
  }

  async getFixture(fixtureId: number) {
    const client = this.supabase.getClient();
    const fixtureRequest = client
      .from("football_fixtures")
      .select("*, league:football_leagues!inner(*)")
      .eq("id", fixtureId)
      .maybeSingle();
    const [
      fixture,
      participantRows,
      events,
      lineups,
      formations,
      scores,
      statistics,
      momentum,
      players,
    ] = await Promise.all([
      fixtureRequest,
      client
        .from("football_fixture_participants")
        .select("*, team:football_teams!inner(*)")
        .eq("fixture_id", fixtureId),
      client
        .from("football_fixture_events")
        .select("*")
        .eq("fixture_id", fixtureId)
        .order("sort_order"),
      client.from("football_fixture_lineups").select("*").eq("fixture_id", fixtureId),
      client.from("football_fixture_formations").select("*").eq("fixture_id", fixtureId),
      client.from("football_fixture_scores").select("*").eq("fixture_id", fixtureId),
      client.from("football_fixture_statistics").select("*").eq("fixture_id", fixtureId),
      client
        .from("football_fixture_momentum")
        .select("*")
        .eq("fixture_id", fixtureId)
        .eq("model_version", "attacking-activity-v1")
        .order("minute")
        .order("extra_minute"),
      client
        .from("football_fixture_player_statistics")
        .select("team_id,player_id,statistics,player:football_players(display_name)")
        .eq("fixture_id", fixtureId),
    ]);
    const dependencyError = fixture.error ?? participantRows.error;
    if (dependencyError) this.unavailable(dependencyError);
    const dataStatus = Object.fromEntries(
      Object.entries(fixture.data?.data_status ?? {}).map(([key, value]) => {
        const section = value as { state: string; checkedAt?: string };
        return [
          key,
          {
            ...section,
            ...(section.checkedAt ? { checkedAt: new Date(section.checkedAt).toISOString() } : {}),
          },
        ];
      }),
    );
    for (const [section, result] of Object.entries({
      events,
      lineups,
      formations,
      scores,
      statistics,
      momentum,
      players,
    })) {
      if (result.error) {
        dataStatus[section] = { state: "error" };
        this.logger.warn({
          operation: "fixture_section",
          fixtureId,
          section,
          code: result.error.code,
        });
      }
    }
    if (!fixture.data) throw new NotFoundException("Fixture not found");
    const participantMap = new Map([[fixtureId, (participantRows.data ?? []) as DataRow[]]]);
    const summary = this.mapSummary(
      fixture.data as DataRow,
      participantMap,
      Date.now(),
      (scores.data ?? []) as DataRow[],
    );
    return footballFixtureDetailSchema.parse({
      ...summary,
      source: fixture.data.api_football_id ? "api-football" : "archived",
      sourceUpdatedAt: fixture.data.provider_last_processed_at
        ? new Date(fixture.data.provider_last_processed_at).toISOString()
        : null,
      elapsed: summary.state.code === null ? null : (fixture.data.elapsed ?? null),
      dataStatus,
      events: (events.data ?? []).map((row) => ({
        extraMinute: row.extra_minute,
        id: row.id,
        info: row.info,
        minute: row.minute,
        playerId: row.player_id,
        playerName: row.player_name,
        relatedPlayerId: row.related_player_id,
        relatedPlayerName: row.related_player_name,
        result: row.result,
        teamId: row.team_id,
        typeCode: row.type_code,
        typeId: row.type_id,
        typeName: row.type_name,
      })),
      formations: (formations.data ?? []).map((row) => ({
        formation: row.formation,
        location: row.location,
        teamId: row.team_id,
      })),
      lengthMinutes: fixture.data.length_minutes,
      playerStatistics: playerPerformances(
        players.error ? [] : (players.data ?? []),
        summary,
        fixture.data.state_code,
      ),
      lineups: (lineups.data ?? []).map((row) => ({
        formationField: row.formation_field,
        formationPosition: row.formation_position,
        id: row.id,
        jerseyNumber: row.jersey_number,
        playerId: row.player_id,
        playerName: row.player_name,
        positionId: row.position_id,
        teamId: row.team_id,
        typeId: row.type_id,
      })),
      momentum: (momentum.data ?? []).map((row) => ({
        extraMinute: row.extra_minute,
        id: row.id,
        minute: row.minute,
        periodId: row.period_id,
        teamId: row.team_id,
        value: Number(row.value),
      })),
      resultInfo: fixture.data.result_info,
      scores: (scores.data ?? []).map((row) => ({
        description: row.description,
        goals: row.goals,
        location: row.location,
        teamId: row.team_id,
      })),
      statistics: (statistics.data ?? []).flatMap((row) => {
        const value = row.value;
        if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return [];
        return [
          {
            teamId: row.team_id,
            typeCode: row.type_code,
            typeId: row.type_id,
            typeName: row.type_name,
            value,
          },
        ];
      }),
    });
  }

  async getFixtureSummariesByIds(fixtureIds: number[]): Promise<FootballFixtureSummary[]> {
    const uniqueIds = [...new Set(fixtureIds)].filter((id) => Number.isInteger(id) && id > 0);
    if (uniqueIds.length === 0) return [];
    const { data, error } = await this.supabase
      .getClient()
      .from("football_fixtures")
      .select("*, league:football_leagues!inner(*)")
      .in("id", uniqueIds);
    if (error) this.unavailable(error);
    const rows = (data ?? []) as unknown as DataRow[];
    const summaries = await this.summariesFor(rows);
    const byId = new Map(summaries.map((summary) => [summary.id, summary]));
    return uniqueIds.flatMap((id) => {
      const fixture = byId.get(id);
      return fixture ? [fixture] : [];
    });
  }

  async getStandings(leagueId: number, seasonId: number) {
    const { data, error } = await this.supabase
      .getClient()
      .from("football_standings")
      .select("*, team:football_teams!inner(*)")
      .eq("league_id", leagueId)
      .eq("season_id", seasonId)
      .order("group_id")
      .order("position")
      .order("team_id");
    if (error) this.unavailable(error);
    const season = await this.supabase
      .getClient()
      .from("football_seasons")
      .select("standings_status,standings_checked_at,coverage")
      .eq("id", seasonId)
      .eq("league_id", leagueId)
      .maybeSingle();
    if (!season.error && !season.data) throw new NotFoundException("League season not found");
    const availability = {
      state: season.error
        ? "error"
        : season.data?.coverage?.standings === false
          ? "unsupported"
          : (season.data?.standings_status ?? "pending"),
      checkedAt: season.data?.standings_checked_at
        ? new Date(season.data.standings_checked_at).toISOString()
        : null,
    };
    return footballStandingsSchema.parse({
      availability,
      data: (data ?? []).map((row) => ({
        groupName: row.group_name ?? null,
        details: this.mapStandingDetails(row.details),
        form: row.form,
        movement: row.movement,
        points: row.points,
        position: row.position,
        team: this.mapTeam(row.team as DataRow),
      })),
      leagueId,
      seasonId,
    });
  }

  private async profileFixtures(
    scope: { leagueId: number; seasonId: number } | { teamId: number },
  ) {
    // A profile is keyed by GOAL IDs and may belong to an archived team or league.
    // Use the nearest stored games, even during a long off-season or provider outage.
    const now = new Date().toISOString();
    const selection =
      "teamId" in scope
        ? "*, league:football_leagues!inner(*), team_filter:football_fixture_participants!inner(team_id)"
        : "*, league:football_leagues!inner(*)";
    const getSide = async (future: boolean) => {
      let query = this.supabase
        .getClient()
        .from("football_fixtures")
        .select(selection as string);
      query =
        "teamId" in scope
          ? query.eq("team_filter.team_id", scope.teamId)
          : query.eq("league_id", scope.leagueId).eq("season_id", scope.seasonId);
      query = future
        ? query.gte("starts_at", now).not("api_football_id", "is", null)
        : query.lt("starts_at", now);
      const { data, error } = await query
        .order("starts_at", { ascending: future })
        .order("id", { ascending: future })
        .limit(20);
      return { rows: (data ?? []) as unknown as DataRow[], error };
    };
    const [results, upcoming] = await Promise.all([getSide(false), getSide(true)]);
    const past = results.rows;
    const next = upcoming.rows;
    const failure = results.error ?? upcoming.error;
    if (failure && !past.length && !next.length) this.unavailable(failure);
    if (failure) this.logger.warn({ operation: "profile_fixtures", code: failure.code, ...scope });
    const recent = past.slice(0, Math.max(10, 20 - next.length)).reverse();
    const rows = [...recent, ...next.slice(0, 20 - recent.length)];
    return {
      fixtures: await this.summariesFor(rows),
      ...(failure ? { fixturesIncomplete: true } : {}),
    };
  }

  // A league's fixture preview includes future games and can omit entire teams.
  // Read a separate bounded window of completed games only when no table exists.
  private async leagueFormFixtures(leagueId: number, seasonId: number) {
    const { data, error } = await this.supabase
      .getClient()
      .from("football_fixtures")
      .select(
        "id,starts_at,state_code,home_score,away_score,participants:football_fixture_participants(location,winner,team:football_teams!inner(id,name))",
      )
      .eq("league_id", leagueId)
      .eq("season_id", seasonId)
      .in("state_code", ["FT", "AET", "PEN"])
      .gte("home_score", 0)
      .gte("away_score", 0)
      .lte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(100);
    if (error) {
      this.logger.warn({ operation: "league_form", leagueId, seasonId, code: error.code });
      return undefined;
    }
    return (data ?? []).flatMap((row) => {
      const result = leagueFormFixtureSchema.safeParse({
        id: row.id,
        startsAt: Number.isFinite(Date.parse(row.starts_at))
          ? new Date(row.starts_at).toISOString()
          : null,
        state: { code: row.state_code },
        homeScore: row.home_score,
        awayScore: row.away_score,
        participants: row.participants,
      });
      return result.success ? [result.data] : [];
    });
  }

  async getLeague(leagueId: number, seasonId?: number) {
    const client = this.supabase.getClient();
    const [league, seasonResult] = await Promise.all([
      this.entities.get("league", leagueId),
      client
        .from("football_seasons")
        .select("id,name,year,is_current,starts_on,ends_on")
        .eq("league_id", leagueId)
        .order("year", { ascending: false, nullsFirst: false })
        .order("starts_on", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .limit(50),
    ]);
    if (seasonResult.error) this.unavailable(seasonResult.error);
    if (league.entityType !== "league") throw new NotFoundException("League not found");

    const seasons = (seasonResult.data ?? []).map((row) => ({
      endsOn: row.ends_on,
      id: Number(row.id),
      isCurrent: Boolean(row.is_current),
      name: row.name,
      startsOn: row.starts_on,
    }));
    // API-Football can list a future season before declaring it current.
    const season =
      seasonId === undefined
        ? (seasons.find((row) => row.isCurrent) ?? seasons[0] ?? null)
        : seasons.find((row) => row.id === seasonId);
    if (season === undefined) throw new NotFoundException("League season not found");
    const fixturesPromise = season
      ? this.profileFixtures({ leagueId, seasonId: season.id }).catch((error: unknown) => {
          if (!(error instanceof ServiceUnavailableException)) throw error;
          return { fixtures: [], fixturesIncomplete: true };
        })
      : Promise.resolve({ fixtures: [] });
    const standingsPromise = season
      ? this.getStandings(leagueId, season.id).catch((error: unknown) => {
          if (!(error instanceof ServiceUnavailableException)) throw error;
          return { data: [], availability: { state: "error" as const, checkedAt: null } };
        })
      : Promise.resolve({ data: [], leagueId, seasonId: 0 });
    const [fixtures, standings] = await Promise.all([fixturesPromise, standingsPromise]);
    const formFixtures =
      season && !standings.data.length
        ? await this.leagueFormFixtures(leagueId, season.id)
        : undefined;
    return footballLeagueProfileSchema.parse({
      ...fixtures,
      ...(formFixtures?.length ? { formFixtures } : {}),
      league: {
        ...(league.country && { country: league.country }),
        id: league.id,
        imageUrl: league.imageUrl,
        name: league.name,
        shortCode: league.shortCode,
        type: league.type,
      },
      season,
      seasons,
      standings: standings.data,
      standingsStatus: "availability" in standings ? standings.availability : undefined,
    });
  }

  async getTeam(teamId: number) {
    const team = await this.entities.get("team", teamId);
    if (team.entityType !== "team") throw new NotFoundException("Team not found");
    const fixtures = await this.profileFixtures({ teamId });
    return footballTeamProfileSchema.parse({
      ...fixtures,
      team: {
        ...(team.country && { country: team.country }),
        founded: team.founded,
        id: team.id,
        imageUrl: team.imageUrl,
        name: team.name,
        shortCode: team.shortCode,
      },
    });
  }

  async getPlayer(playerId: number) {
    const client = this.supabase.getClient();
    const player = await this.entities.get("player", playerId);
    if (player.entityType !== "player") throw new NotFoundException("Player not found");
    const now = Date.now();
    // Keep each query bounded and order by kickoff, not provider ingestion order.
    // Events can include a player who never arrived in lineup or statistics feeds.
    const history = (table: string, fields: string, limit: number) => {
      const query = client
        .from(table)
        .select(
          `fixture_id,team_id,team:football_teams(name),fixture:football_fixtures!inner(name,starts_at,state_code,api_football_id),${fields}`,
        )
        .lte("fixture.starts_at", new Date(now).toISOString())
        .order("fixture(starts_at)", { ascending: false })
        .order("fixture_id", { ascending: false })
        .limit(limit);
      return table === "football_fixture_events"
        ? query.or(`player_id.eq.${playerId},related_player_id.eq.${playerId}`)
        : query.eq("player_id", playerId);
    };
    const sources = await Promise.all([
      history("football_fixture_lineups", "type_id,jersey_number", 20),
      history("football_fixture_player_statistics", "statistics", 20),
      history(
        "football_fixture_events",
        "type_code,type_name,player_id,related_player_id,info",
        50,
      ),
    ]);
    const recentFixtures = playerHistory(
      playerId,
      sources.map(({ data }) => (data ?? []) as unknown as PlayerHistoryRow[]),
      now,
    );
    const failure = sources.find((result) => result.error)?.error;
    if (failure && !recentFixtures.length) this.unavailable(failure);
    if (failure) this.logger.warn({ operation: "player_history", playerId, code: failure.code });
    return footballPlayerProfileSchema.parse({
      player: {
        dateOfBirth: player.dateOfBirth,
        displayName: player.displayName,
        id: player.id,
        imageUrl: player.imageUrl,
      },
      recentFixtures,
      ...(failure ? { fixturesIncomplete: true } : {}),
    });
  }

  private async summariesFor(rows: DataRow[], now = Date.now()) {
    const [participants, kicks] = await Promise.all([
      this.participantsFor(rows.map((row) => Number(row.id))),
      this.shootoutsFor(
        rows.filter((row) => row.state_code === "PEN").map((row) => Number(row.id)),
      ),
    ]);
    return rows.map((row) => this.mapSummary(row, participants, now, kicks.get(Number(row.id))));
  }

  private async shootoutsFor(fixtureIds: number[]) {
    const result = new Map<number, DataRow[]>();
    if (!fixtureIds.length) return result;
    const { data, error } = await this.supabase
      .getClient()
      .from("football_fixture_scores")
      .select("fixture_id,team_id,location,description,goals")
      .eq("description", "PENALTY")
      .in("fixture_id", fixtureIds);
    if (error) {
      this.logger.warn({ operation: "fixture_shootouts", code: error.code });
      return result;
    }
    for (const row of (data ?? []) as DataRow[]) {
      const id = Number(row.fixture_id);
      result.set(id, [...(result.get(id) ?? []), row]);
    }
    return result;
  }

  private confirmedShootout(scores: DataRow[], sides: DataRow[]) {
    const kicks = scores.filter((row) => row.description === "PENALTY");
    if (kicks.length !== 2 || sides.length !== 2) return;
    const goalsFor = (location: string) => {
      const kick = kicks.find((row) => row.location === location);
      const side = sides.find((row) => row.location === location);
      if (
        !kick ||
        !side ||
        (kick.team_id != null && Number(kick.team_id) !== Number((side.team as DataRow).id))
      )
        return;
      if (typeof kick.goals === "number" && Number.isInteger(kick.goals) && kick.goals >= 0)
        return kick.goals;
    };
    const home = goalsFor("home");
    const away = goalsFor("away");
    if (home == null || away == null || home === away) return;
    const winner = home > away ? "home" : "away";
    if (sides.some((side) => side.winner != null && side.winner !== (side.location === winner)))
      return;
    return { home, away };
  }

  private async participantsFor(fixtureIds: number[]): Promise<Map<number, DataRow[]>> {
    const result = new Map<number, DataRow[]>();
    if (fixtureIds.length === 0) return result;
    const { data, error } = await this.supabase
      .getClient()
      .from("football_fixture_participants")
      .select("*, team:football_teams!inner(*)")
      .in("fixture_id", fixtureIds);
    if (error) this.unavailable(error);
    for (const row of (data ?? []) as DataRow[]) {
      const id = Number(row.fixture_id);
      result.set(id, [...(result.get(id) ?? []), row]);
    }
    return result;
  }

  private mapSummary(
    row: DataRow,
    participants: Map<number, DataRow[]>,
    now = Date.now(),
    scores: DataRow[] = [],
  ): FootballFixtureSummary {
    const id = Number(row.id);
    const league = row.league as DataRow;
    const observed = Date.parse(String(row.provider_last_processed_at));
    const kickoff = Date.parse(String(row.starts_at));
    const live =
      Boolean(row.is_live) &&
      observed >= now - liveObservationTtlMs &&
      kickoff <= now &&
      kickoff >= now - liveKickoffTtlMs;
    // The provider cutover reset is_live, but legacy in-play status codes survive.
    const code = String(row.state_code ?? "");
    const inProgress =
      Boolean(row.is_live) ||
      liveStatusCodes.has(code) ||
      code.startsWith("INPLAY") ||
      code === "BREAK";
    const scheduled = code === "NS" || code === "TBD";
    const missedKickoff = scheduled && kickoff < now - kickoffGraceMs;
    const unknownResult = (inProgress && !live) || missedKickoff;
    // Use the same evidence on every route. A missed kickoff or an old
    // provider status by itself is not an observation of the score.
    const saved =
      !live &&
      row.is_live === true &&
      liveStatusCodes.has(code) &&
      row.home_score != null &&
      row.away_score != null &&
      observed >= kickoff &&
      observed <= now;
    const shootout =
      !unknownResult && code === "PEN"
        ? this.confirmedShootout(scores, participants.get(id) ?? [])
        : undefined;
    // The archive can contain real partial scores even when its state was lost.
    const hideScore =
      row.api_football_id != null && (scheduled || code === "PST" || code === "CANC");
    return {
      ...(saved && { scoreObservedAt: new Date(observed).toISOString() }),
      ...(shootout && { shootout }),
      awayScore: hideScore ? null : (row.away_score as number | null),
      homeScore: hideScore ? null : (row.home_score as number | null),
      id,
      isLive: live,
      league: {
        ...(typeof league.country_name === "string" && { country: league.country_name }),
        id: Number(league.id),
        imageUrl: league.image_url as string | null,
        name: String(league.name),
      },
      name: String(row.name),
      participants: (participants.get(id) ?? []).map((participant) => ({
        location: participant.location as "home" | "away",
        team: this.mapTeam(participant.team as DataRow),
        winner: participant.winner as boolean | null,
      })),
      seasonId: Number(row.season_id),
      stage: row.stage_id
        ? { id: Number(row.stage_id), name: (row.stage_name as string | null) ?? null }
        : null,
      round: row.round_name
        ? {
            id: row.round_id == null ? null : Number(row.round_id),
            name: (row.round_name as string | null) ?? null,
          }
        : null,
      startsAt: new Date(String(row.starts_at)).toISOString(),
      state: {
        code: unknownResult ? null : (row.state_code as string | null),
        id: Number(row.state_id),
        name: unknownResult ? "รออัปเดตผล" : (row.state_name as string | null),
      },
    };
  }

  private mapTeam(row: DataRow) {
    return {
      ...(typeof row.country_name === "string" && { country: row.country_name }),
      founded: row.founded as number | null,
      id: Number(row.id),
      imageUrl: row.image_url as string | null,
      name: String(row.name),
      shortCode: row.short_code as string | null,
    };
  }

  private mapStandingDetails(value: unknown): Record<string, number | null> {
    const numeric = (raw: unknown) => {
      if (typeof raw !== "number" && (typeof raw !== "string" || !raw.trim())) return null;
      const number = Number(raw);
      return Number.isFinite(number) ? number : null;
    };
    if (value && typeof value === "object" && !Array.isArray(value))
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, numeric(item)]));
    if (!Array.isArray(value)) return {};
    return Object.fromEntries(
      value.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as DataRow;
        const key = String(
          (row.type as DataRow | undefined)?.developer_name ?? row.type_id ?? "unknown",
        );
        return [[key, numeric(row.value)]];
      }),
    );
  }

  private encodeCursor(
    startsAt: string,
    id: number,
    order: "asc" | "desc",
    saved: boolean,
  ): string {
    return Buffer.from(
      JSON.stringify({ id, order, startsAt, ...(saved ? { saved } : {}) }),
    ).toString("base64url");
  }

  private decodeCursor(value: string): z.infer<typeof cursorSchema> {
    try {
      return cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    } catch {
      throw new BadRequestException("Invalid fixture cursor");
    }
  }

  private unavailable(cause?: unknown): never {
    if (cause && typeof cause === "object") {
      const error = cause as Record<string, unknown>;
      this.logger.error({
        code: error.code,
        details: error.details,
        event: "football_database_query_failed",
        hint: error.hint,
        message: error.message,
      });
    }
    throw new ServiceUnavailableException("Football data is unavailable");
  }
}
