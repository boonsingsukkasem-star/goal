import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  aiAnalysisRequestResponseSchema,
  aiComparisonRequestResponseSchema,
  aiComparisonResponseSchema,
  footballFixtureDetailSchema,
  footballPlayerProfileSchema,
  footballTeamProfileSchema,
  aiMatchAnalysisResponseSchema,
  type AiCompareEntityType,
  type AiLanguage,
} from "@goal-app/contracts";
import { aiAnalysisJobSchema, queueNames, type QueueJobData } from "@goal-app/jobs";
import { z } from "zod";

import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { SupabaseUserService } from "../auth/supabase-user.service";
import type { AuthPrincipal } from "../auth/auth-principal";
import { assertPositiveId } from "../common/http/assert-positive-id";
import type { Environment } from "../config/environment";
import { FootballReadService } from "../football/football-read.service";
import { AiOutboxService } from "../platform/queue/ai-outbox.service";
import { NotificationsService } from "../notifications/notifications.service";
import { sanitizeAiJobError } from "./ai-job-error";
import { AI_MATCH_PROMPT_VERSION } from "./match-prompt";
import { OpenAiFootballService } from "./openai-football.service";

export const AI_MAX_DELIVERIES = 8;
export const AI_COMPARE_PROMPT_VERSION = "entity-compare-v3";
type DataRow = Record<string, unknown>;

// Public match reads and private comparisons never expose provider or account details.
function failureStatus(row: DataRow | null) {
  if (row?.status !== "failed") return {};
  const unavailable = [
    "OPENAI_ACCESS_DENIED",
    "OPENAI_KEY_INVALID",
    "OPENAI_KEY_EXPIRED",
    "OPENAI_QUOTA_EXHAUSTED",
    "OPENAI_RATE_LIMITED",
    "OPENAI_TIMEOUT",
    "OPENAI_UNAVAILABLE",
  ].includes(String(row.error_code));
  return { failureReason: unavailable ? "service_unavailable" : "generation_failed" };
}
const count = z.number().int().nonnegative().nullish();
const comparisonStats = z.object({
  games: z
    .object({
      minutes: count,
      position: z.string().max(16).nullish(),
      rating: z.preprocess(
        (value) =>
          typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : value,
        z.number().min(0).max(10).nullish(),
      ),
    })
    .nullish(),
  goals: z.object({ total: count, assists: count, saves: count, conceded: count }).nullish(),
  shots: z.object({ total: count, on: count }).nullish(),
  passes: z.object({ total: count, key: count }).nullish(),
  tackles: z.object({ total: count, interceptions: count }).nullish(),
  cards: z.object({ yellow: count, red: count }).nullish(),
});
// Public profiles and jobs queued before this enrichment omit per-game statistics.
const comparisonPlayer = footballPlayerProfileSchema.extend({
  recentFixtures: z.array(
    footballPlayerProfileSchema.shape.recentFixtures.element
      .extend({
        stateCode: z.string().nullable().optional(),
        statistics: comparisonStats.optional(),
      })
      .transform(({ statistics, ...fixture }) => {
        // Normalize both new reservations and snapshots queued before this change.
        if (fixture.participation === "unused")
          return { ...fixture, goals: null, assists: null, rating: null };
        if (!statistics) return fixture;
        const { games, goals, shots, passes, tackles } = statistics;
        // Providers also send cards and goals conceded as zero for bench-only rows.
        // These fields don't establish that the player was on the pitch.
        const played =
          fixture.participation === "starter" ||
          fixture.participation === "substitute" ||
          [
            fixture.minutes,
            fixture.goals,
            fixture.assists,
            games?.minutes,
            goals?.total,
            goals?.assists,
            goals?.saves,
            shots?.total,
            shots?.on,
            passes?.total,
            passes?.key,
            tackles?.total,
            tackles?.interceptions,
          ].some((value) => (value ?? 0) > 0);
        if (!played) return fixture;
        if (games?.rating === 0 && !(games.minutes ?? fixture.minutes)) {
          return { ...fixture, statistics: { ...statistics, games: { ...games, rating: null } } };
        }
        return { ...fixture, statistics };
      }),
  ),
});

export interface AiAnalysisMetadata {
  deliveryCount: number;
  messageId: string;
  topicName?: string;
}

@Injectable()
export class AiAnalysisService {
  private readonly logger = new Logger("AiAnalysis");
  private readonly nextOutboxRetry = new Map<string, number>();
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(SupabaseUserService) private readonly userData: SupabaseUserService,
    @Inject(FootballReadService) private readonly football: FootballReadService,
    @Inject(OpenAiFootballService) private readonly openai: OpenAiFootballService,
    @Inject(AiOutboxService) private readonly outbox: AiOutboxService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async getMatchAnalysis(fixtureId: number, language: AiLanguage, analysisId?: string) {
    assertPositiveId(fixtureId, "fixtureId");
    const query = this.supabase
      .getClient()
      .from("ai_match_analyses")
      .select(
        "id,generation_id,status,error_code,updated_at,result,generated_at,model,prompt_version,source_updated_at",
      )
      .eq("fixture_id", fixtureId)
      .eq("language", language);
    if (analysisId) query.eq("id", analysisId);
    const { data, error } = await query
      .order("updated_at", { ascending: false })
      .limit(analysisId ? 1 : 10);
    if (error) throw new ServiceUnavailableException("AI analysis is unavailable");
    if (!data || data.length === 0) {
      const { data: fixture, error: fixtureError } = await this.supabase
        .getClient()
        .from("football_fixtures")
        .select("id")
        .eq("id", fixtureId)
        .maybeSingle();
      if (fixtureError) throw new ServiceUnavailableException("AI analysis is unavailable");
      if (!fixture) throw new NotFoundException("Fixture not found");
    }

    const rows = (data ?? []) as DataRow[];
    const row = rows[0] ?? null;
    if (row) await this.recoverQueuedJob("match", row);
    const completed = rows.find(
      (candidate) => candidate.status === "completed" && candidate.result,
    );
    const analysis = completed
      ? {
          ...(completed.result as object),
          fixtureId,
          generatedAt: new Date(String(completed.generated_at)).toISOString(),
          language,
          model: String(completed.model),
          promptVersion: String(completed.prompt_version),
          sourceUpdatedAt: new Date(String(completed.source_updated_at)).toISOString(),
        }
      : null;
    return aiMatchAnalysisResponseSchema.parse({
      analysis,
      ...failureStatus(row),
      fixtureId,
      status: row?.status ?? null,
      updatedAt: row ? new Date(String(row.updated_at)).toISOString() : null,
    });
  }

  async requestMatchAnalysis(fixtureId: number, language: AiLanguage, principal: AuthPrincipal) {
    assertPositiveId(fixtureId, "fixtureId");
    const { data, error } = await this.reserveMatchWithSnapshot(fixtureId, language, principal);
    if (error?.code === "P0002") throw new NotFoundException("Fixture not found");
    if (error) throw new ServiceUnavailableException("Unable to reserve AI analysis");
    const reservation = (data as DataRow[] | null)?.[0];
    if (!reservation) throw new ServiceUnavailableException("Unable to reserve AI analysis");

    await this.handleReservation(reservation);
    return aiAnalysisRequestResponseSchema.parse({
      fixtureId,
      quotaRemaining: Number(reservation.quota_remaining),
      status: reservation.analysis_status,
    });
  }

  async process(
    job: QueueJobData[typeof queueNames.aiAnalysis],
    metadata: AiAnalysisMetadata,
  ): Promise<void> {
    const { data, error } = await this.supabase.getClient().rpc("claim_ai_job_v2", { p_job: job });
    const claim = data as DataRow | null;
    if (error || !claim) throw new ServiceUnavailableException("Unable to claim AI job");
    if (claim.outcome === "already_finished" || claim.outcome === "superseded") return;
    const attempt = claim.attempt;
    if (
      claim.outcome !== "claimed" ||
      typeof attempt !== "number" ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1
    ) {
      // A busy lease can also be a lost claim reply. Redeliver until the
      // first worker commits or the lease expires.
      throw new ServiceUnavailableException("AI job claim was not acknowledged");
    }

    let generation: Awaited<
      ReturnType<OpenAiFootballService["analyzeMatch" | "compareEntities"]>
    > | null = null;
    let failure: ReturnType<typeof sanitizeAiJobError> | null = null;
    try {
      // Database retries and duplicate deliveries do not consume model attempts.
      if (attempt > AI_MAX_DELIVERIES) throw new Error("AI attempt budget exhausted");
      generation =
        job.type === "compare-entities"
          ? await this.processComparison(job, claim)
          : await this.openai.analyzeMatch(
              footballFixtureDetailSchema.parse(claim.input_snapshot),
              job.language,
            );
    } catch (cause) {
      failure = sanitizeAiJobError(cause);
    }

    // Never convert a storage failure into a provider failure. A lost response
    // may mean that the result and any terminal evidence already committed.
    const terminal = failure !== null && (!failure.retryable || attempt >= AI_MAX_DELIVERIES);
    const outcome = await this.finishAiJob({
      p_job: job,
      p_attempt: attempt,
      p_message_id: metadata.messageId,
      p_delivery_count: metadata.deliveryCount,
      p_generation: generation ? { ...generation, model: this.openai.model } : null,
      p_error_code: failure?.message ?? null,
      p_terminal: terminal,
    });
    if (outcome === "already_finished" || outcome === "stale_attempt") return;
    if (failure && outcome === "queued" && !terminal) throw failure;
    if (failure && outcome === "failed" && terminal) {
      this.logger.warn({
        status: "dead_lettered",
        messageId: metadata.messageId,
        attempt,
        error: failure.message,
      });
      return;
    }
    if (outcome !== "completed" || !generation) {
      throw new ServiceUnavailableException("AI job outcome was not acknowledged");
    }
    if (job.type === "analyze-match" && "summary" in generation.content) {
      await this.notifications
        .stageAiContextNotifications(
          job.fixtureId,
          job.analysisId,
          generation.content.summary.short,
          generation.content.confidence,
        )
        .catch(() =>
          this.logger.warn({ analysisId: job.analysisId, status: "notification_outbox_pending" }),
        );
    }
  }

  async requestComparison(
    input: {
      entityType: AiCompareEntityType;
      language: AiLanguage;
      leftId: number;
      rightId: number;
    },
    principal: AuthPrincipal,
  ) {
    assertPositiveId(input.leftId, "leftId");
    assertPositiveId(input.rightId, "rightId");
    if (input.leftId === input.rightId) {
      throw new HttpException("Comparison entities must be different", HttpStatus.BAD_REQUEST);
    }
    const [leftSnapshot, rightSnapshot] =
      input.entityType === "team"
        ? await Promise.all([
            this.football.getTeam(input.leftId),
            this.football.getTeam(input.rightId),
          ])
        : await this.playerSnapshots(input.leftId, input.rightId);
    const dailyLimit = this.config.get("AI_DAILY_REQUEST_LIMIT", { infer: true });
    const { data, error } = await this.supabase.getClient().rpc("reserve_ai_comparison", {
      p_daily_limit: dailyLimit,
      p_entity_type: input.entityType,
      p_language: input.language,
      p_left_id: input.leftId,
      p_prompt_version: AI_COMPARE_PROMPT_VERSION,
      p_right_id: input.rightId,
      p_user_id: principal.userId,
      p_left_snapshot: leftSnapshot,
      p_right_snapshot: rightSnapshot,
    });
    if (error?.code === "P0002") throw new NotFoundException("Comparison entity not found");
    if (error) throw new ServiceUnavailableException("Unable to reserve AI comparison");
    const reservation = (data as DataRow[] | null)?.[0];
    if (!reservation) throw new ServiceUnavailableException("Unable to reserve AI comparison");
    await this.handleReservation(reservation);
    return aiComparisonRequestResponseSchema.parse({
      comparisonId: reservation.comparison_id,
      quotaRemaining: Number(reservation.quota_remaining),
      status: reservation.comparison_status,
    });
  }

  private async playerSnapshots(leftId: number, rightId: number) {
    const profiles = await Promise.all([
      this.football.getPlayer(leftId),
      this.football.getPlayer(rightId),
    ]);
    const fixtureIds = [
      ...new Set(profiles.flatMap((profile) => profile.recentFixtures.map((row) => row.fixtureId))),
    ];
    if (!fixtureIds.length) return profiles;
    // One bounded read for the two ten-match histories. A player on a squad
    // sheet is not necessarily an appearance, and missing metrics are not zero.
    const { data, error } = await this.supabase
      .getClient()
      // Keep the fixture even if a player appears only in lineups or events.
      .from("football_fixtures")
      .select(
        "id,state_code,players:football_fixture_player_statistics(team_id,player_id,statistics)",
      )
      .in("players.player_id", [leftId, rightId])
      .in("id", fixtureIds);
    if (error) throw new ServiceUnavailableException("Player comparison statistics unavailable");
    return profiles.map((profile) =>
      comparisonPlayer.parse({
        ...profile,
        recentFixtures: profile.recentFixtures.map((fixture) => {
          const game = data?.find((item) => item.id === fixture.fixtureId);
          const row = game?.players.find(
            (item: { team_id: number; player_id: number }) =>
              item.team_id === fixture.teamId && item.player_id === profile.player.id,
          );
          const stats = comparisonStats.safeParse(row?.statistics?.[0]);
          return {
            ...fixture,
            stateCode: game?.state_code ?? null,
            ...(stats.success && { statistics: stats.data }),
          };
        }),
      }),
    );
  }

  async getComparison(comparisonId: string, principal: AuthPrincipal) {
    const { data, error } = await this.userData
      .getClient(principal)
      .from("ai_comparisons")
      .select(
        "id,generation_id,entity_type,language,left_id,right_id,status,error_code,result,updated_at",
      )
      .eq("id", comparisonId)
      .maybeSingle();
    if (error) throw new ServiceUnavailableException("AI comparison is unavailable");
    if (!data) throw new NotFoundException("AI comparison not found");
    await this.recoverQueuedJob("comparison", data);
    return aiComparisonResponseSchema.parse({
      comparisonId: data.id,
      ...failureStatus(data),
      entityType: data.entity_type,
      language: data.language,
      leftId: data.left_id,
      result: data.status === "completed" ? data.result : null,
      rightId: data.right_id,
      status: data.status,
      updatedAt: new Date(data.updated_at).toISOString(),
    });
  }

  private async recoverQueuedJob(kind: "match" | "comparison", row: DataRow) {
    const now = Date.now();
    const generationId = String(row.generation_id);
    if (
      row.status !== "queued" ||
      !(now - Date.parse(String(row.updated_at)) >= 20_000) ||
      (this.nextOutboxRetry.get(generationId) ?? 0) > now
    )
      return;
    // Polls may recover only a due, unpublished handoff for this generation.
    for (const [key, until] of this.nextOutboxRetry) {
      if (until <= now) this.nextOutboxRetry.delete(key);
    }
    if (this.nextOutboxRetry.size >= 100) return;
    this.nextOutboxRetry.set(generationId, now + 30_000);
    try {
      if (kind === "match") await this.outbox.retryMatch(String(row.id), generationId);
      else await this.outbox.retryComparison(String(row.id), generationId);
    } catch {
      this.logger.warn({ kind, status: "ai_outbox_pending" });
    }
  }

  private async processComparison(
    job: Extract<QueueJobData[typeof queueNames.aiAnalysis], { type: "compare-entities" }>,
    claim: DataRow,
  ) {
    const schema = job.entityType === "team" ? footballTeamProfileSchema : comparisonPlayer;
    return this.openai.compareEntities(
      job.entityType,
      schema.parse(claim.left_snapshot),
      schema.parse(claim.right_snapshot),
      job.language,
      job.requestedAt,
    );
  }

  private async finishAiJob(args: DataRow): Promise<string> {
    const client = this.supabase.getClient();
    for (let write = 1; write <= 2; write++) {
      try {
        const { data, error } = await client.rpc("finish_ai_job_v2", args);
        if (
          !error &&
          typeof data === "string" &&
          ["completed", "failed", "queued", "already_finished", "stale_attempt"].includes(data)
        ) {
          return data;
        }
      } catch {
        // Replay only the fenced write with the original generation and attempt.
      }
      this.logger.warn({ status: "ai_job_write_unconfirmed", messageId: args.p_message_id, write });
    }
    throw new ServiceUnavailableException("AI job storage is unavailable");
  }

  async recordDeadLetter(
    payload: unknown,
    metadata: AiAnalysisMetadata,
    error: unknown,
  ): Promise<void> {
    const parsed = aiAnalysisJobSchema.safeParse(payload);
    const idempotencyKey = parsed.success
      ? parsed.data.type === "analyze-match"
        ? `ai-analysis:${parsed.data.analysisId}:${parsed.data.generationId}`
        : `ai-comparison:${parsed.data.comparisonId}:${parsed.data.generationId}`
      : `invalid:${metadata.messageId}`;
    const message = parsed.success ? sanitizeAiJobError(error).message : "INVALID_JOB_PAYLOAD";
    const { error: writeError } = await this.supabase
      .getClient()
      .rpc("record_ai_analysis_dead_letter", {
        p_delivery_count: metadata.deliveryCount,
        p_error_message: message,
        p_idempotency_key: idempotencyKey,
        p_message_id: metadata.messageId,
        p_payload: payload,
      });
    if (writeError) throw new ServiceUnavailableException("AI dead-letter evidence is unavailable");
    this.logger.warn({
      deliveryCount: metadata.deliveryCount,
      error: message,
      messageId: metadata.messageId,
      status: "dead_lettered",
      topic: metadata.topicName ?? queueNames.aiAnalysis,
    });
  }

  private async reserveMatchWithSnapshot(
    fixtureId: number,
    language: AiLanguage,
    principal: AuthPrincipal,
  ) {
    const dailyLimit = this.config.get("AI_DAILY_REQUEST_LIMIT", { infer: true });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { data: revision, error: revisionError } = await this.supabase
        .getClient()
        .from("football_fixtures")
        .select("provider_last_processed_at,updated_at")
        .eq("id", fixtureId)
        .maybeSingle();
      if (revisionError) throw new ServiceUnavailableException("Unable to read fixture revision");
      if (!revision) throw new NotFoundException("Fixture not found");
      const snapshot = await this.football.getFixture(fixtureId);
      const sourceUpdatedAt = String(revision.provider_last_processed_at ?? revision.updated_at);
      const result = await this.supabase.getClient().rpc("reserve_ai_match_analysis", {
        p_daily_limit: dailyLimit,
        p_expected_source_updated_at: sourceUpdatedAt,
        p_fixture_id: fixtureId,
        p_input_snapshot: snapshot,
        p_language: language,
        p_prompt_version: AI_MATCH_PROMPT_VERSION,
        p_user_id: principal.userId,
      });
      if (result.error?.code === "P0003" && attempt === 0) continue;
      return result;
    }
    throw new ServiceUnavailableException("Fixture changed while reserving AI analysis");
  }

  private async handleReservation(reservation: DataRow): Promise<void> {
    if (reservation.reservation_outcome === "quota_exhausted") {
      throw new HttpException("Daily AI analysis quota reached", HttpStatus.TOO_MANY_REQUESTS);
    }
    // Even a busy reservation can repair an expired queue handoff.
    try {
      await this.outbox.dispatchPending();
    } catch {
      this.logger.warn({ status: "outbox_pending" });
    }
    if (reservation.reservation_outcome === "source_busy") {
      throw new ServiceUnavailableException("Previous analysis still in progress. Retry later.");
    }
  }
}
