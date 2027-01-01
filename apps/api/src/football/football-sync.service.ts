import { randomUUID } from "node:crypto";

import { Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { QueueJobData } from "@goal-app/jobs";

import { AI_MATCH_PROMPT_VERSION } from "../ai/match-prompt";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { Environment } from "../config/environment";
import { AiOutboxService } from "../platform/queue/ai-outbox.service";
import { NotificationsService } from "../notifications/notifications.service";
import { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";
import { FootballReadService } from "./football-read.service";
import { claimCalendarDays, publishCalendarDay } from "./football-calendar";
import {
  ApiFootballRequestError,
  ApiFootballService,
  ApiFootballDailyBudgetError,
  dailyRequestReserve,
  secondsToBudgetReset,
} from "./provider/api-football.service";
import { liveStatusCodes, type ApiFootballFixture } from "./provider/api-football.schemas";
import { calculateMomentum, momentumModelVersion, type StatSnapshot } from "./football-momentum";

type FootballSyncJob = QueueJobData["football-sync"];

function isPlayedFinal(code: string | null) {
  return code === "FT" || code === "AET" || code === "PEN";
}

function hasFinalScore(row: ApiFootballFixture) {
  return (
    isPlayedFinal(row.fixture.status.short) && row.goals.home != null && row.goals.away != null
  );
}

// Never let a schedule-only correction replace an observed match in progress or a result.
function isScheduleChange(previous: string | null, row: ApiFootballFixture) {
  return (
    (previous === "NS" || previous === "TBD") && ["PST", "CANC"].includes(row.fixture.status.short)
  );
}

export interface FootballSyncMetadata {
  deliveryCount: number;
  messageId: string;
  topicName?: string;
}

@Injectable()
export class FootballSyncService {
  private readonly logger = new Logger("FootballSync");

  constructor(
    @Inject(ApiFootballService) private readonly provider: ApiFootballService,
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(VercelQueuePublisher) private readonly queue: VercelQueuePublisher,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(FootballReadService) private readonly football: FootballReadService,
    @Inject(AiOutboxService) private readonly aiOutbox: AiOutboxService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async process(job: FootballSyncJob, metadata: FootballSyncMetadata): Promise<void> {
    const startedAt = performance.now();
    const idempotencyKey = `api-football-sync:${job.correlationId}`;
    const client = this.supabase.getClient();
    const { data: processed, error: lookupError } = await client.rpc("is_football_sync_processed", {
      p_idempotency_key: idempotencyKey,
      p_message_id: metadata.messageId,
    });
    if (lookupError) throw new ServiceUnavailableException("Football sync ledger is unavailable");
    if (processed) {
      this.logExecution(job, metadata, startedAt, "duplicate");
      return;
    }

    try {
      const result = await this.execute(job);
      const { error } = await client.rpc("record_football_sync_processed", {
        p_idempotency_key: idempotencyKey,
        p_message_id: metadata.messageId,
        p_result: result,
      });
      if (error)
        throw new ServiceUnavailableException("Football sync result could not be recorded");
      this.logExecution(job, metadata, startedAt, "succeeded");
    } catch (error) {
      await this.recordFeedIssue(error).catch(() => undefined);
      // A retry during the same daily ceiling cannot make progress and
      // may mistake a held hourly lease for a successful scan.
      const permanent =
        error instanceof ApiFootballDailyBudgetError ||
        (error instanceof ApiFootballRequestError &&
          [401, 403, 404, 422].includes(error.status ?? 0));
      if (!permanent && metadata.deliveryCount < 8) {
        this.logExecution(job, metadata, startedAt, "retrying", error);
        throw error;
      }
      await this.recordDeadLetter(job, metadata, idempotencyKey, error);
      this.logExecution(job, metadata, startedAt, "dead_lettered", error);
    }
  }

  async recordInvalidPayload(
    payload: unknown,
    metadata: FootballSyncMetadata,
    error: unknown,
  ): Promise<void> {
    const client = this.supabase.getClient();
    const { error: writeError } = await client.rpc("record_football_sync_dead_letter", {
      p_delivery_count: metadata.deliveryCount,
      p_error_message: this.errorMessage(error),
      p_idempotency_key: `invalid:${metadata.messageId}`,
      p_message_id: metadata.messageId,
      p_payload: payload,
    });
    if (writeError)
      throw new ServiceUnavailableException("Invalid football job could not be quarantined");
    this.logger.warn({
      correlationId: "invalid",
      deliveryCount: metadata.deliveryCount,
      durationMs: 0,
      error: this.errorMessage(error),
      messageId: metadata.messageId,
      status: "dead_lettered",
      topic: metadata.topicName ?? "football-sync",
    });
  }

  private async execute(job: FootballSyncJob): Promise<Record<string, unknown>> {
    if (job.type === "sync-catalog") {
      await this.syncCatalog();
      return { type: job.type };
    }
    if (job.type === "sync-fixture") {
      const { data, error } = await this.supabase
        .getClient()
        .from("football_fixtures")
        .select("api_football_id")
        .eq("id", job.fixtureId)
        .single();
      if (error || !data?.api_football_id)
        throw new ServiceUnavailableException("Fixture upstream identity is unavailable");
      const fetchedAt = new Date().toISOString();
      for (const fixture of await this.provider.getFixtureDetails([data.api_football_id]))
        await this.ingestFixture(fixture, true, fetchedAt);
      return { fixtureId: job.fixtureId, type: job.type };
    }
    if (job.type === "sync-standings") {
      await this.syncStandings(job.seasonId);
      return { seasonId: job.seasonId, type: job.type };
    }
    if (job.type === "sync-fixture-page") {
      const fetchedAt = new Date().toISOString();
      const page = await this.provider.getFixturesPage(job.date, job.date, job.page);
      await this.ingestBatch(page.data, "fixture", fetchedAt);
      await this.recordCalendarDate(job.date);
      return { date: job.date, fixtures: page.data.length, type: job.type };
    }
    if (job.type === "sync-fixture-window") {
      await this.syncCatalog();
      const plan = await this.provider.subscription();
      const today = new Date();
      const midnight = Date.parse(today.toISOString().slice(0, 10));
      const dates = this.datesBetween(job.startDate, job.endDate);
      dates.sort((a, b) => Math.abs(Date.parse(a) - midnight) - Math.abs(Date.parse(b) - midnight));
      if (plan.free) {
        // Keep the three daily refreshes independent of any catch-up failure.
        const core = [0, -1, 1].map((offset) =>
          new Date(midnight + offset * 86400000).toISOString().slice(0, 10),
        );
        for (const date of core) await publishCalendarDay(this.queue, date, today);
        const extra = await claimCalendarDays(
          this.supabase,
          dates.filter((date) => !core.includes(date)),
          4,
        );
        for (const date of extra) await publishCalendarDay(this.queue, date, today);
      } else {
        for (const date of dates) await publishCalendarDay(this.queue, date, today);
      }
      return { type: job.type };
    }
    await this.syncLive(true);
    return { type: job.type };
  }

  async refreshFixtureIfDue(
    fixtureId: number,
  ): Promise<"quota" | "unavailable" | "pending" | undefined> {
    const client = this.supabase.getClient();
    const { data, error } = await client
      .from("football_fixtures")
      .select(
        "api_football_id,season_id,starts_at,detail_checked_at,is_live,state_code,data_status",
      )
      .eq("id", fixtureId)
      .maybeSingle();
    if (error) return "unavailable";
    if (!data?.api_football_id) return;
    const lease = { p_lock_key: `api-football:detail:${fixtureId}`, p_owner_token: randomUUID() };
    let held = false;
    try {
      const age = data.detail_checked_at
        ? Date.now() - new Date(data.detail_checked_at).getTime()
        : Infinity;
      const start = new Date(data.starts_at).getTime();
      const nearKickoff =
        ["NS", "TBD"].includes(data.state_code) &&
        start < Date.now() + 3600_000 &&
        start > Date.now() - 6 * 3600_000;
      const minimumAge = data.is_live || nearKickoff ? 60_000 : 15 * 60_000;
      if (age < minimumAge) return;
      // Older live scans marked event-only snapshots as full details. Repair these
      // on demand while avoiding further paid requests for settled results.
      const sections = data.data_status ?? {};
      const checkedAfterMatch =
        data.detail_checked_at && Date.parse(data.detail_checked_at) >= start + 90 * 60_000;
      const complete = ["statistics", "lineups", "players"].some(
        (key) => sections[key] && sections[key].state !== "pending",
      );
      if (checkedAfterMatch && complete && !data.is_live && start < Date.now() - 48 * 3600_000)
        return;
      const plan = await this.provider.subscription();
      const historical =
        ["FT", "AET", "PEN", "NS", "TBD", "INT", "SUSP"].includes(data.state_code) &&
        start < Date.now() - 48 * 3600_000;
      if (
        plan.free &&
        (age < 3600_000 || (!historical && Math.abs(start - Date.now()) > 48 * 3600_000))
      )
        return;
      const { data: acquired, error: lockError } = await client.rpc("try_acquire_cron_lock", {
        ...lease,
        p_ttl_seconds: plan.free ? 3600 : 60,
      });
      if (lockError) return "unavailable";
      if (!acquired) return historical && !complete ? "pending" : undefined;
      held = true;
      const fetchedAt = new Date().toISOString();
      const providerId = Number(data.api_football_id);
      if (plan.free && historical) {
        const ids = [providerId];
        const limit = this.config.get("FOOTBALL_DETAIL_BATCH_SIZE", { infer: true });
        if (data.season_id && limit > 1) {
          const nearby = await client
            .from("football_fixtures")
            .select("api_football_id")
            .eq("season_id", data.season_id)
            .neq("id", fixtureId)
            .not("api_football_id", "is", null)
            .is("detail_checked_at", null)
            .in("state_code", ["FT", "AET", "PEN"])
            .gte("starts_at", new Date(start - 7 * 86400_000).toISOString())
            .lte(
              "starts_at",
              new Date(Math.min(start + 7 * 86400_000, Date.now() - 4 * 3600_000)).toISOString(),
            )
            .order("starts_at", { ascending: false })
            .limit(limit - 1);
          if (!nearby.error)
            for (const row of nearby.data ?? []) ids.push(Number(row.api_football_id));
        }
        const details = await this.provider.getFixtureDetails(ids, true);
        const target = details.find(
          (row) =>
            row.fixture.id === providerId &&
            (hasFinalScore(row) || isScheduleChange(data.state_code, row)),
        );
        if (!target) return "unavailable";
        await this.ingestBatch(
          [target, ...details.filter((row) => row !== target && hasFinalScore(row))],
          "fixture",
          fetchedAt,
        );
        return;
      }
      const detail = await this.provider.getFixture(providerId, plan.free);
      if (isPlayedFinal(data.state_code) && !hasFinalScore(detail)) return "unavailable";
      await this.ingestFixture(detail, false, fetchedAt);
    } catch (error) {
      this.logger.warn({
        operation: "fixture_detail_refresh",
        fixtureId,
        error: this.errorMessage(error),
      });
      if (held && error instanceof ApiFootballRequestError && error.status === 429) {
        try {
          const release = await client.rpc("release_cron_lock", lease);
          if (release.error) throw release.error;
        } catch {
          this.logger.warn({ operation: "fixture_detail_lease_release", fixtureId });
        }
      }
      // An optional detail read cannot establish a calendar or live-feed outage.
      return error instanceof ApiFootballRequestError && error.status === 429
        ? "quota"
        : "unavailable";
    }
  }

  async syncCatalog(): Promise<void> {
    const allowed = this.config.get("API_FOOTBALL_LEAGUE_IDS", { infer: true });
    const leagues = (await this.provider.getLeagues()).filter(
      (item) => !allowed.length || allowed.includes((item as { league: { id: number } }).league.id),
    );
    await this.ingestBatch(leagues, "league");
    await this.recordFeed();
  }

  async ingestBatch(
    items: unknown[],
    kind: "league" | "fixture",
    fetchedAt = new Date().toISOString(),
  ) {
    const conflicts: string[] = [];
    const write = async (payload: unknown[]): Promise<void> => {
      const { error } = await this.supabase.getClient().rpc("ingest_api_football_batch", {
        payload,
        p_fetched_at: fetchedAt,
        p_kind: kind,
      });
      if (!error) return;
      if (!["23505", "23514"].includes(error.code) || conflicts.length >= 5) {
        throw new ServiceUnavailableException(`Football batch ingestion failed (${error.code})`);
      }
      // A single conflicting participant must not roll back hundreds of unrelated games.
      // Limit retries on systemic failures, and still send conflicts to the queue's retry policy.
      if (payload.length === 1) {
        conflicts.push(error.code);
        this.logger.warn({
          operation: "football_batch_conflict",
          kind,
          code: error.code,
          providerId: (payload[0] as ApiFootballFixture)?.fixture?.id,
        });
        return;
      }
      const middle = Math.floor(payload.length / 2);
      await write(payload.slice(0, middle));
      await write(payload.slice(middle));
    };
    for (let offset = 0; offset < items.length; offset += 100) {
      await write(items.slice(offset, offset + 100));
    }
    if (conflicts.length)
      throw new ServiceUnavailableException(
        `Football batch ingestion failed (${[...new Set(conflicts)].join(", ")}, ${conflicts.length} conflicts)`,
      );
  }

  async recordFeed(fields: Record<string, unknown> = {}) {
    const plan = await this.provider.subscription();
    const { error } = await this.supabase
      .getClient()
      .from("football_feed_status")
      .upsert({
        id: true,
        plan: plan.free ? "free" : "paid",
        refresh_seconds: plan.free
          ? 3600
          : this.config.get("FOOTBALL_LIVE_INTERVAL_SECONDS", { infer: true }),
        updated_at: new Date().toISOString(),
        ...fields,
      });
    if (error) throw new ServiceUnavailableException("Football feed status could not be saved");
  }

  async recordCalendarDate(date: string) {
    const { error } = await this.supabase
      .getClient()
      .rpc("record_football_calendar_date", { p_date: date });
    if (error) throw new ServiceUnavailableException("Calendar freshness could not be recorded");
  }

  async recordFeedIssue(error: unknown) {
    const code =
      error instanceof ApiFootballDailyBudgetError
        ? "daily_quota"
        : error instanceof ApiFootballRequestError
          ? error.status === 429
            ? "quota"
            : error.status === 403
              ? "plan"
              : "provider"
          : "sync";
    await this.supabase
      .getClient()
      .from("football_feed_status")
      .update({ issue_code: code, updated_at: new Date().toISOString() })
      .eq("id", true);
  }

  async refreshStandingsIfDue(
    leagueId: number,
    seasonId?: number,
  ): Promise<"plan_limited" | "quota" | "error" | undefined> {
    const client = this.supabase.getClient();
    let query = client
      .from("football_seasons")
      .select("id,coverage,is_current,ends_on,standings_checked_at,standings_status")
      .eq("league_id", leagueId)
      .not("year", "is", null);
    if (seasonId) query = query.eq("id", seasonId);
    const { data, error } = await query
      .order("is_current", { ascending: false })
      .order("year", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return "error";
    if (!data) return;
    // No subscription probe is needed to explain explicitly unsupported
    // coverage or to display a table already checked after the season ended.
    if (data.coverage?.standings === false) return;
    if (
      data.is_current === false &&
      data.standings_status === "available" &&
      data.ends_on &&
      data.standings_checked_at &&
      Date.parse(data.standings_checked_at) >= Date.parse(data.ends_on) + 86400_000
    )
      return;
    // Avoid querying the provider for a table that cannot yet be due on any plan.
    if (
      data.standings_status !== "plan_limited" &&
      data.standings_checked_at &&
      Date.now() - Date.parse(data.standings_checked_at) < 900_000
    )
      return;
    try {
      const plan = await this.provider.subscription();
      const cooldown =
        data.standings_status === "unsupported" ||
        (data.standings_status === "plan_limited" && plan.free)
          ? 86400_000
          : data.standings_status === "plan_limited"
            ? 0
            : plan.free
              ? 3600_000
              : 900_000;
      if (
        data.standings_checked_at &&
        Date.now() - Date.parse(data.standings_checked_at) < cooldown
      )
        return;
      const lease = {
        p_lock_key: `api-football:standings:${data.id}${!plan.free && data.standings_status === "plan_limited" ? ":paid-retry" : ""}`,
        p_owner_token: randomUUID(),
      };
      const { data: acquired, error: lockError } = await client.rpc("try_acquire_cron_lock", {
        ...lease,
        p_ttl_seconds: plan.free ? 3600 : 900,
      });
      if (lockError) return "error";
      if (!acquired) return;
      try {
        await this.syncStandings(Number(data.id), plan.free);
      } catch (error) {
        // No upstream table was read. Keep its original timestamp and let a
        // later request retry once the live reserve or the rate limit changes.
        if (error instanceof ApiFootballRequestError && error.status === 429) {
          const release = await client.rpc("release_cron_lock", lease);
          if (release.error) this.logger.warn({ operation: "standings_lease_release", leagueId });
          return "quota";
        }
        throw error;
      }
    } catch (error) {
      this.logger.warn({
        operation: "standings_refresh",
        leagueId,
        error: this.errorMessage(error),
      });
      if (error instanceof ApiFootballRequestError && error.status === 429) return "quota";
      return error instanceof ApiFootballRequestError && [401, 403].includes(error.status ?? 0)
        ? "plan_limited"
        : "error";
    }
  }

  async syncStandings(seasonId: number, onDemand = false): Promise<void> {
    const client = this.supabase.getClient();
    const { data, error } = await client
      .from("football_seasons")
      .select("year,coverage,league:football_leagues!inner(api_football_id)")
      .eq("id", seasonId)
      .single();
    if (error || !data?.year) throw new ServiceUnavailableException("Season is unavailable");
    const mark = async (state: string) => {
      const result = await client
        .from("football_seasons")
        .update({ standings_status: state, standings_checked_at: new Date().toISOString() })
        .eq("id", seasonId);
      if (result.error) throw new ServiceUnavailableException("Standings status unavailable");
    };
    // Fixture ingestion can create seasons before the coverage catalog arrives.
    if ((data.coverage as Record<string, unknown>)?.standings === false) {
      await mark("unsupported");
      return;
    }
    try {
      const league = data.league as unknown as { api_football_id: number };
      const response = await this.provider.getStandings(
        league.api_football_id,
        data.year,
        onDemand,
      );
      // The ingestion RPC replaces the entire stored table, including on a
      // successful empty result. Never replace it with a different competition.
      const upstream = (
        response[0] as { league?: { id?: number; season?: number; standings?: unknown } } | null
      )?.league;
      const tables = response.length ? upstream?.standings : [];
      if (
        response.length > 1 ||
        (response.length === 1 &&
          (upstream?.id !== league.api_football_id || upstream.season !== data.year)) ||
        !Array.isArray(tables) ||
        !tables.every(Array.isArray)
      )
        throw new ApiFootballRequestError("Invalid standings response", 502);
      const result = await client.rpc("ingest_api_football_standings", {
        p_season_id: seasonId,
        payload: tables,
      });
      if (result.error) throw new ServiceUnavailableException("Standings ingestion failed");
      await mark(
        tables.some((group) => Array.isArray(group) && group.length) ? "available" : "empty",
      );
    } catch (error) {
      if (error instanceof ApiFootballRequestError && error.status === 429) throw error;
      if (error instanceof ApiFootballRequestError && error.status === 403) {
        await mark("plan_limited");
        return;
      }
      await mark("error");
      throw error;
    }
  }

  async syncLive(scheduleAi: boolean): Promise<void> {
    const plan = await this.provider.subscription();
    // A delayed provider reset must not spend the shared hourly scan lease.
    if (plan.remaining <= dailyRequestReserve) throw new ApiFootballDailyBudgetError();
    const client = this.supabase.getClient();
    if (plan.free) {
      const { data: acquired, error: leaseError } = await client.rpc("try_acquire_cron_lock", {
        p_lock_key: "api-football:free-hourly",
        p_owner_token: randomUUID(),
        p_ttl_seconds: Math.min(3600, secondsToBudgetReset()),
      });
      if (leaseError) throw new ServiceUnavailableException("Football quota lease unavailable");
      if (!acquired) return;
    }
    const fetchedAt = new Date().toISOString();
    const live = await this.provider.getInplayLivescores();
    await this.ingestBatch(live, "fixture", fetchedAt);
    // Merge detail writes into the same fanout lookup. A detail outage must not
    // suppress goal, card or half-time updates that the live scan already saved.
    const persisted = [...live];
    let issue: string | null = null;
    try {
      const reconciliation = plan.free
        ? await this.reconcileFreeScores(new Date(fetchedAt), persisted)
        : { allowDetail: true, issue: null };
      issue = reconciliation.issue;
      if (reconciliation.allowDetail) await this.reconcileDetails(plan.free, scheduleAi, persisted);
    } catch (error) {
      // The live snapshot has already been saved. A denied detail batch
      // must not leave the last successful live check stuck on an older scan.
      if (!(error instanceof ApiFootballDailyBudgetError)) throw error;
      issue = "daily_quota";
    } finally {
      await this.stageFollowedFixturesSafely(persisted);
    }
    await client.rpc("prune_football_snapshots");
    await this.recordFeed({ live_updated_at: new Date().toISOString(), issue_code: issue });
  }

  // One live scan plus at most two more provider calls per hourly lease. After
  // midnight (or a missed rollover), yesterday's scores take the detail slot.
  private async reconcileFreeScores(now: Date, persisted: ApiFootballFixture[]) {
    const today = now.toISOString().slice(0, 10);
    const midnight = Date.parse(today);
    let rollover = now.getUTCHours() < 6;
    if (!rollover) {
      const { data, error } = await this.supabase
        .getClient()
        .from("football_feed_status")
        .select("live_updated_at")
        .eq("id", true)
        .maybeSingle();
      const last = Date.parse(data?.live_updated_at ?? "");
      rollover =
        !error &&
        (!Number.isFinite(last) ||
          (last < midnight + 6 * 3600_000 && now.getTime() - last > 2 * 3600_000));
    }
    const dates = [today];
    if (rollover) dates.push(new Date(midnight - 86_400_000).toISOString().slice(0, 10));
    const liveIds = new Set(persisted.map(({ fixture }) => fixture.id));
    let slots = 2;
    for (const date of dates) {
      try {
        slots--;
        const updates = await this.reconcileFreeFixtures(date, liveIds);
        if (updates === null)
          slots++; // No unresolved fixtures, no provider call.
        else persisted.push(...updates);
      } catch (error) {
        // A failed secondary snapshot cannot invalidate the live scores already stored.
        const status = error instanceof ApiFootballRequestError ? error.status : null;
        this.logger.warn({ operation: "free_final_scores", date, status });
        if (error instanceof ApiFootballDailyBudgetError)
          return { allowDetail: false, issue: "daily_quota" };
        if (status === 401 || status === 403 || status === 429)
          return { allowDetail: false, issue: status === 429 ? "quota" : "plan" };
      }
    }
    return { allowDetail: slots > 0, issue: null };
  }

  private async reconcileFreeFixtures(
    date: string,
    liveIds: Set<number>,
  ): Promise<ApiFootballFixture[] | null> {
    const fetchedAt = new Date().toISOString();
    const start = Date.parse(date);
    // Busy days exceed one database page. Page by unique provider ID before
    // spending the single provider call for this date.
    const pending = new Map<number, string | null>();
    const pageSize = 500;
    let after = 0;
    for (;;) {
      const { data, error } = await this.supabase
        .getClient()
        .from("football_fixtures")
        .select("api_football_id,state_code")
        .gt("api_football_id", after)
        .gte("starts_at", new Date(start).toISOString())
        .lt("starts_at", new Date(start + 86_400_000).toISOString())
        .lte("starts_at", fetchedAt)
        .or("is_live.eq.true,state_code.in.(NS,TBD,INT,SUSP)")
        .order("api_football_id")
        .limit(pageSize);
      if (error) throw new ServiceUnavailableException("Pending fixtures are unavailable");
      for (const row of data ?? []) {
        const id = Number(row.api_football_id);
        if (!liveIds.has(id)) pending.set(id, row.state_code);
      }
      if (!data || data.length < pageSize) break;
      after = Number(data[data.length - 1]!.api_football_id);
    }
    if (!pending.size) return null;

    const page = await this.provider.getFixturesPage(date, date, 1);
    const updates: ApiFootballFixture[] = [];
    for (const entry of page.data) {
      const { fixture } = entry;
      const kickoff = Date.parse(fixture.date);
      if (
        !pending.has(fixture.id) ||
        !(hasFinalScore(entry) || isScheduleChange(pending.get(fixture.id) ?? null, entry)) ||
        !(kickoff >= start && kickoff < start + 86_400_000 && kickoff <= Date.parse(fetchedAt))
      )
        continue;
      pending.delete(fixture.id);
      // Date summaries are not authoritative detail reads. An empty array or
      // score object would delete previously stored events or detailed stats.
      const summary = { ...entry };
      delete summary.events;
      delete summary.lineups;
      delete summary.statistics;
      delete summary.players;
      if (
        summary.score &&
        !Object.values(summary.score).some((score) => score.home != null && score.away != null)
      )
        delete summary.score;
      updates.push(summary);
    }
    await this.ingestBatch(updates, "fixture", fetchedAt);
    return updates;
  }

  private async reconcileDetails(
    free: boolean,
    scheduleAi: boolean,
    persisted: ApiFootballFixture[],
  ) {
    const client = this.supabase.getClient();
    // Durable reconciliation: recover final whistles after restarts, and collect post-match corrections.
    const limit = this.config.get("FOOTBALL_DETAIL_BATCH_SIZE", { infer: true });
    const { data: due, error } = await client
      .from("football_fixtures")
      .select("api_football_id,state_code")
      .not("api_football_id", "is", null)
      .gte("starts_at", new Date(Date.now() - 26 * 3600_000).toISOString())
      .lte("starts_at", new Date(Date.now() + 60 * 60_000).toISOString())
      .or(
        `detail_checked_at.is.null,detail_checked_at.lt.${new Date(Date.now() - 60_000).toISOString()}`,
      )
      .order("is_live", { ascending: false })
      .order("detail_checked_at", { ascending: true, nullsFirst: true })
      .limit(limit);
    if (error) throw new ServiceUnavailableException("Fixture reconciliation is unavailable");
    // A Free date scan omits details. Give new finals first access to
    // the same detail request before the next hourly scan loses that context.
    const settled = persisted.filter(hasFinalScore).map((row) => row.fixture.id);
    const finalIds = new Set(settled);
    const ids = new Set<number>(free ? settled : []);
    for (const row of due ?? []) {
      const id = Number(row.api_football_id);
      ids.add(id);
      if (isPlayedFinal(row.state_code)) finalIds.add(id);
    }
    const detailAt = new Date().toISOString();
    for (const fixture of await this.provider.getFixtureDetails([...ids].slice(0, limit))) {
      if (finalIds.has(fixture.fixture.id) && !hasFinalScore(fixture)) continue;
      await this.ingestFixture(fixture, scheduleAi, detailAt, persisted);
    }
  }

  async ingestFixture(
    fixture: ApiFootballFixture,
    scheduleAi: boolean,
    fetchedAt = new Date().toISOString(),
    notificationBatch?: ApiFootballFixture[],
  ): Promise<number> {
    const client = this.supabase.getClient();
    const { data, error } = await client.rpc("ingest_api_football_fixture", {
      payload: fixture,
      p_fetched_at: fetchedAt,
    });
    if (error)
      throw new ServiceUnavailableException(
        `Fixture ingestion failed (${error.code ?? "database"})`,
      );
    const id = Number(data);
    // Optional derivatives must never prevent score ingestion or make a whole match unavailable.
    if (fixture.statistics)
      await this.updateMomentum(id).catch((error) =>
        this.logger.warn({ operation: "momentum", fixtureId: id, error: this.errorMessage(error) }),
      );
    if (scheduleAi) {
      await this.scheduleMilestoneAnalysis(fixture, id).catch((error) =>
        this.logger.warn({
          operation: "ai_schedule",
          fixtureId: id,
          error: this.errorMessage(error),
        }),
      );
    }
    if (notificationBatch) notificationBatch.push(fixture);
    else await this.stageFollowedFixturesSafely([fixture]);
    return id;
  }

  private async updateMomentum(fixtureId: number) {
    const client = this.supabase.getClient();
    const { data, error } = await client
      .from("football_stat_snapshots")
      .select("captured_at,minute,extra,statistics")
      .eq("fixture_id", fixtureId)
      .order("captured_at", { ascending: false })
      .limit(2);
    if (error) throw error;
    if (!data || data.length < 2) return;
    for (const point of calculateMomentum(data[1] as StatSnapshot, data[0] as StatSnapshot)) {
      const result = await client.rpc("save_football_momentum", {
        p_fixture_id: fixtureId,
        p_team_id: point.teamId,
        p_minute: point.minute,
        p_extra: point.extraMinute,
        p_value: point.value,
        p_model: momentumModelVersion,
        p_evidence: point.evidence,
      });
      if (result.error) throw result.error;
    }
  }

  private async stageFollowedFixturesSafely(fixtures: ApiFootballFixture[]): Promise<void> {
    // A developer can read the same hosted database. Only production may wake followers.
    if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "production") return;
    const now = Date.now();
    const candidates = new Set<number>();
    for (const { fixture, lineups } of fixtures) {
      const elapsed = now - Date.parse(fixture.date);
      const code = fixture.status.short;
      const live = liveStatusCodes.has(code) && elapsed >= 0 && elapsed <= 6 * 3600_000;
      const final = ["FT", "AET", "PEN"].includes(code) && elapsed >= 0 && elapsed <= 4 * 3600_000;
      const lineup = code === "NS" && lineups?.length && elapsed >= -2 * 3600_000 && elapsed <= 0;
      if (live || final || lineup) candidates.add(fixture.id);
    }
    const ids = [...candidates];
    for (let offset = 0; offset < ids.length; offset += 100) {
      try {
        const { data, error } = await this.supabase
          .getClient()
          .from("football_fixtures")
          .select("id,match_follows!inner(fixture_id)")
          .in("api_football_id", ids.slice(offset, offset + 100))
          .eq("match_follows.notifications_enabled", true)
          .limit(1, { referencedTable: "match_follows" });
        if (error) throw error;
        // The join returns one parent per match, regardless of follower count.
        for (const row of data ?? []) await this.stageNotificationsSafely(Number(row.id));
      } catch {
        this.logger.warn({
          operation: "followed_fixtures",
          status: "notification_reconciliation_pending",
        });
      }
    }
  }

  private async stageNotificationsSafely(fixtureId: number): Promise<void> {
    try {
      await this.notifications.stageFixtureNotifications(fixtureId);
    } catch (error) {
      this.logger.warn({
        error: this.errorMessage(error),
        fixtureId,
        status: "notification_reconciliation_pending",
      });
    }
  }

  private async scheduleMilestoneAnalysis(
    fixture: ApiFootballFixture,
    fixtureId: number,
  ): Promise<void> {
    const code = fixture.fixture.status.short;
    const triggerKey =
      code === "HT" ? "halftime" : ["FT", "AET", "PEN"].includes(code) ? "fulltime" : null;
    if (!triggerKey) return;
    const allowedLeagueIds = this.config.get("AI_AUTO_LEAGUE_IDS", { infer: true });
    if (!allowedLeagueIds.includes(fixture.league.id)) return;
    const { data, error } = await this.reserveMilestoneWithSnapshot(fixtureId, triggerKey);
    if (error) throw new ServiceUnavailableException("Automatic AI analysis reservation failed");
    const reservation = (data as Record<string, unknown>[] | null)?.[0];
    if (!reservation) throw new ServiceUnavailableException("Automatic AI reservation is empty");
    if (["budget_exhausted", "not_eligible"].includes(String(reservation.reservation_outcome))) {
      this.logger.warn({
        fixtureId,
        outcome: reservation.reservation_outcome,
        status: "automatic_ai_skipped",
        triggerKey,
      });
      return;
    }
    await this.aiOutbox.dispatchPending();
  }

  private async reserveMilestoneWithSnapshot(fixtureId: number, triggerKey: string) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { data: revision, error: revisionError } = await this.supabase
        .getClient()
        .from("football_fixtures")
        .select("provider_last_processed_at,updated_at")
        .eq("id", fixtureId)
        .maybeSingle();
      if (revisionError || !revision) {
        throw new ServiceUnavailableException("Automatic AI fixture revision is unavailable");
      }
      const snapshot = await this.football.getFixture(fixtureId);
      const result = await this.supabase.getClient().rpc("reserve_system_ai_match_analysis", {
        p_allowed_league_ids: [snapshot.league.id],
        p_daily_limit: this.config.get("AI_SYSTEM_DAILY_LIMIT", { infer: true }),
        p_expected_source_updated_at: String(
          revision.provider_last_processed_at ?? revision.updated_at,
        ),
        p_fixture_id: fixtureId,
        p_input_snapshot: snapshot,
        p_language: "th",
        p_prompt_version: AI_MATCH_PROMPT_VERSION,
        p_trigger_key: triggerKey,
      });
      if (result.error?.code === "P0003" && attempt === 0) continue;
      return result;
    }
    throw new ServiceUnavailableException("Fixture changed during automatic AI reservation");
  }

  private async recordDeadLetter(
    job: FootballSyncJob,
    metadata: FootballSyncMetadata,
    idempotencyKey: string,
    error: unknown,
  ): Promise<void> {
    const { error: writeError } = await this.supabase
      .getClient()
      .rpc("record_football_sync_dead_letter", {
        p_delivery_count: metadata.deliveryCount,
        p_error_message: this.errorMessage(error),
        p_idempotency_key: idempotencyKey,
        p_message_id: metadata.messageId,
        p_payload: job,
      });
    if (writeError) throw error;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "Unknown football sync error";
  }

  private datesBetween(startDate: string, endDate: string): string[] {
    const dates: string[] = [];
    const cursor = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);
    while (cursor <= end) {
      dates.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
  }

  private logExecution(
    job: FootballSyncJob,
    metadata: FootballSyncMetadata,
    startedAt: number,
    status: "dead_lettered" | "duplicate" | "retrying" | "succeeded",
    error?: unknown,
  ): void {
    const entry = {
      correlationId: job.correlationId,
      deliveryCount: metadata.deliveryCount,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      error: error ? this.errorMessage(error) : undefined,
      jobType: job.type,
      messageId: metadata.messageId,
      status,
      topic: metadata.topicName ?? "football-sync",
    };
    if (error) this.logger.warn(entry);
    else this.logger.log(entry);
  }
}
