import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { newsIngestionJobSchema, type QueueJobData } from "@goal-app/jobs";

import { sanitizeAiJobError } from "../ai/ai-job-error";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { Environment } from "../config/environment";
import { NotificationsService } from "../notifications/notifications.service";
import { RuntimeCacheService } from "../platform/cache/runtime-cache.service";
import { OpenAiNewsService } from "./openai-news.service";
import { writeStructuredLog } from "../common/http/structured-log";

type NewsJob = QueueJobData["news-ingestion"];
type DataRow = Record<string, unknown>;
export interface NewsQueueMetadata {
  deliveryCount: number;
  messageId: string;
  topicName?: string;
}

@Injectable()
export class NewsIngestionService {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(OpenAiNewsService) private readonly openai: OpenAiNewsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(RuntimeCacheService) private readonly cache: RuntimeCacheService,
  ) {}

  async process(job: NewsJob, metadata: NewsQueueMetadata): Promise<void> {
    const startedAt = performance.now();
    const context = {
      correlationId: job.correlationId,
      deliveryCount: metadata.deliveryCount,
      language: job.language,
      messageId: metadata.messageId,
      topicKey: job.topicKey,
    };
    const { data, error } = await this.supabase.getClient().rpc("reserve_news_ingestion_v2", {
      p_correlation_id: job.correlationId,
      p_daily_limit: this.config.get("NEWS_SYSTEM_DAILY_LIMIT", { infer: true }),
      p_language: job.language,
      p_message_id: metadata.messageId,
      p_topic_key: job.topicKey,
    });
    const reservation = (data as DataRow[] | null)?.[0];
    if (error || !reservation) this.unavailable();
    if (reservation.should_process === false) {
      const outcome = reservation.outcome;
      if (outcome === "in_progress") {
        // An unconfirmed commit may leave a six-minute lease. Redeliver until
        // it expires or the original worker commits, without generating again.
        writeStructuredLog("warn", "NewsIngestion", { ...context, event: "job_in_progress" });
        this.unavailable();
      }
      if (
        !["already_processed", "completed", "budget_exhausted", "terminal_failure"].includes(
          String(outcome),
        )
      ) {
        this.unavailable();
      }
      writeStructuredLog("info", "NewsIngestion", { ...context, event: "job_skipped", outcome });
      return;
    }

    const attempt = reservation.attempt_count;
    if (
      reservation.should_process !== true ||
      typeof attempt !== "number" ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1
    )
      this.unavailable();
    writeStructuredLog("info", "NewsIngestion", { ...context, attempt, event: "job_started" });
    const maximumAttempts = 8;
    let articles: Awaited<ReturnType<OpenAiNewsService["research"]>> = [];
    let failure: ReturnType<typeof sanitizeAiJobError> | null = null;
    try {
      // Storage outages can cause more queue deliveries than actual claims.
      if (attempt > maximumAttempts) this.unavailable();
      articles = await this.openai.research(job);
    } catch (cause) {
      failure = sanitizeAiJobError(cause);
    }
    const terminal = failure !== null && (!failure.retryable || attempt >= maximumAttempts);
    const result = await this.finish({
      p_articles: articles,
      p_attempt_count: attempt,
      p_correlation_id: job.correlationId,
      p_delivery_count: metadata.deliveryCount,
      p_error_code: failure?.message ?? null,
      p_message_id: metadata.messageId,
      p_payload: job,
      p_terminal: terminal,
    });

    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
    if (result.outcome === "already_processed" || result.outcome === "stale_attempt") {
      writeStructuredLog("info", "NewsIngestion", {
        ...context,
        event: "job_skipped",
        outcome: result.outcome,
        attempt,
      });
      return;
    }
    if (failure) {
      if (result.outcome !== (terminal ? "failed" : "retryable_failure")) this.unavailable();
      writeStructuredLog("error", "NewsIngestion", {
        ...context,
        attempt,
        durationMs,
        error: failure.message,
        retryable: !terminal,
        event: "job_failed",
      });
      // A terminal outcome already includes its dead letter and processed marker.
      if (!terminal) throw failure;
      return;
    }

    const articleIds = result.articleIds;
    if (
      result.outcome !== "completed" ||
      !Array.isArray(articleIds) ||
      !articleIds.every((id) => typeof id === "string" && id.length > 0)
    )
      this.unavailable();
    await this.cache.expireTag("news").catch(() =>
      writeStructuredLog("warn", "NewsIngestion", {
        ...context,
        status: "bounded_by_cache_ttl",
      }),
    );
    for (const articleId of articleIds) {
      await this.notifications.stageNewsNotifications(articleId).catch(() =>
        writeStructuredLog("warn", "NewsIngestion", {
          ...context,
          articleId,
          status: "cron_reconciliation_pending",
        }),
      );
    }
    writeStructuredLog("info", "NewsIngestion", {
      ...context,
      attempt,
      articleCount: articleIds.length,
      durationMs,
      event: "job_completed",
    });
  }

  private async finish(args: Record<string, unknown>): Promise<DataRow> {
    // A lost response does not mean rollback. Replay the identical transaction
    // once before requesting redelivery. Never convert an uncertain commit to
    // an OpenAI failure or schedule duplicate fanout.
    for (let request = 0; request < 2; request += 1) {
      try {
        const { data, error } = await this.supabase
          .getClient()
          .rpc("finish_news_ingestion_v2", args);
        if (!error && data && typeof data.outcome === "string") return data;
      } catch {
        // Errors from the transport may include credentials or a raw article.
      }
      writeStructuredLog("warn", "NewsIngestion", {
        correlationId: args.p_correlation_id,
        event: "job_commit_unconfirmed",
        attempt: args.p_attempt_count,
        request: request + 1,
      });
    }
    this.unavailable();
  }

  async recordDeadLetter(
    payload: unknown,
    metadata: NewsQueueMetadata,
    cause: unknown,
  ): Promise<void> {
    const parsed = newsIngestionJobSchema.safeParse(payload);
    const idempotencyKey = parsed.success
      ? `news-ingestion:${parsed.data.correlationId}`
      : `invalid:${metadata.messageId}`;
    const { error } = await this.supabase.getClient().rpc("record_news_ingestion_dead_letter", {
      p_delivery_count: metadata.deliveryCount,
      p_error_message: parsed.success ? sanitizeAiJobError(cause).message : "INVALID_JOB_PAYLOAD",
      p_idempotency_key: idempotencyKey,
      p_message_id: metadata.messageId,
      p_payload: payload,
    });
    if (error) this.unavailable();
  }

  private unavailable(): never {
    throw new ServiceUnavailableException("News ingestion is temporarily unavailable");
  }
}
