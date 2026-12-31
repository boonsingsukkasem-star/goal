import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { FootballCatalogItem } from "@goal-app/contracts";
import { queueNames } from "@goal-app/jobs";

import { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { Environment } from "../config/environment";
import { FootballProviderEntityService } from "../football/football-provider-entity.service";
import { NotificationsService } from "../notifications/notifications.service";
import { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";
import { writeStructuredLog } from "../common/http/structured-log";
import { emptySearchHeadline } from "./news-headline";

type DataRow = Record<string, unknown>;

function newsTopic(entity: FootballCatalogItem) {
  const name = (entity.entityType === "player" ? entity.displayName : entity.name).trim();
  if (!name || name.length > 160) return null;
  let context = "";
  if (entity.entityType === "player") {
    if (entity.dateOfBirth) context = "born " + entity.dateOfBirth.slice(0, 4);
  } else if (entity.country) context = entity.country;
  else if (entity.entityType === "team" && entity.recentLeague) {
    context =
      "recent league: " +
      [entity.recentLeague.name, entity.recentLeague.country].filter(Boolean).join(", ");
  }
  const subject = context ? name + " (" + context + ")" : name;
  const query = subject + " football latest news injury transfer lineup interview";
  // Keep identifying context intact if the optional keywords exceed the queue limit.
  if (subject.length > 300) return null;
  return { entityName: name, query: query.length <= 300 ? query : subject };
}

const refused = new Set([
  "OPENAI_QUOTA_EXHAUSTED",
  "OPENAI_KEY_EXPIRED",
  "OPENAI_KEY_INVALID",
  "OPENAI_ACCESS_DENIED",
]);

// Keep the worker's processed-event key stable across queue deduplication windows
// and restarts of the local worker. A refusal gets its own deterministic UUIDv8.
function retryCorrelationId(key: string) {
  const bytes = createHash("sha256").update(key).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const id = bytes.toString("hex", 0, 16);
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join(
    "-",
  );
}

function secureEqual(actual: string, expected: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(actual).digest(),
    createHash("sha256").update(expected).digest(),
  );
}

@Injectable()
export class NewsCronService {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(FootballProviderEntityService)
    private readonly footballEntities: FootballProviderEntityService,
    @Inject(VercelQueuePublisher) private readonly queue: VercelQueuePublisher,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async enqueue(authorization?: string, mode: "daily" | "retry-refused" = "daily") {
    this.authorize(authorization);
    const startedAt = performance.now();
    writeStructuredLog("info", "NewsCron", { event: "run_started", mode });
    const ownerToken = randomUUID();
    const client = this.supabase.getClient();
    const { data: acquired, error: lockError } = await client.rpc("try_acquire_cron_lock", {
      p_lock_key: "cron:news-ingestion",
      p_owner_token: ownerToken,
      p_ttl_seconds: 300,
    });
    if (lockError) {
      writeStructuredLog("error", "NewsCron", {
        error: lockError.message,
        event: "run_failed",
        stage: "acquire_lock",
      });
      this.unavailable();
    }
    if (!acquired) {
      writeStructuredLog("warn", "NewsCron", { event: "run_skipped", reason: "lock_held" });
      return { enqueued: 0, fanoutsReconciled: 0, purged: 0, skipped: true };
    }

    try {
      const maxTopics = this.config.get("NEWS_MAX_TOPICS_PER_RUN", { infer: true });
      const globalTopics = this.config
        .get("NEWS_GLOBAL_TOPICS", { infer: true })
        .slice(0, maxTopics)
        .map((query) => ({
          query,
          topicKey: `global:${createHash("sha256").update(query).digest("hex").slice(0, 16)}`,
        }));
      const remaining = maxTopics - globalTopics.length;
      // Displace the final global topic only after resolving an actual favorite.
      const reserved = remaining === 0 && maxTopics > 1;
      const entityTopics = reserved
        ? await this.entityTopics(1, true).catch(() => {
            writeStructuredLog("warn", "NewsCron", { event: "favorite_topic_unavailable" });
            return [];
          })
        : remaining > 0
          ? await this.entityTopics(remaining, false)
          : [];
      const topics = [...globalTopics.slice(0, maxTopics - entityTopics.length), ...entityTopics];
      const languages = this.config.get("NEWS_INGESTION_LANGUAGES", { infer: true });
      const now = new Date();
      const dayBucket = now.toISOString().slice(0, 10);
      const retries =
        mode === "retry-refused"
          ? await this.refusedTopics(
              topics.map((topic) => topic.topicKey),
              dayBucket,
            )
          : null;
      let enqueued = 0;
      for (const topic of topics) {
        const parentId = retries?.get(topic.topicKey);
        if (retries && !parentId) continue;
        const idempotencyKey = parentId
          ? `news-retry:${parentId}`
          : `news-ingestion:${topic.topicKey}:${dayBucket}`;
        // One research job produces every configured language from the same sources.
        for (const language of languages.slice(0, 1)) {
          const correlationId = parentId ? retryCorrelationId(idempotencyKey) : randomUUID();
          await this.queue.publish(
            queueNames.newsIngestion,
            {
              ...topic,
              correlationId,
              language,
              requestedAt: now.toISOString(),
              schemaVersion: 1,
              type: "ingest-topic",
            },
            {
              idempotencyKey,
              retentionSeconds: 48 * 60 * 60,
            },
          );
          enqueued += 1;
        }
      }
      const fanoutsReconciled = retries ? 0 : await this.reconcileNewsFanouts();
      const { data: purged, error: purgeError } = retries
        ? { data: 0, error: null }
        : await client.rpc("purge_expired_news");
      if (purgeError) writeStructuredLog("warn", "NewsCron", { error: purgeError.message });
      const result = {
        enqueued,
        fanoutsReconciled,
        purged: Number(purged ?? 0),
        skipped: false,
      };
      writeStructuredLog("info", "NewsCron", {
        ...result,
        mode,
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        event: "run_completed",
        topicsSelected: topics.length,
      });
      return result;
    } catch (cause) {
      writeStructuredLog("error", "NewsCron", {
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        error: cause instanceof Error ? cause.message : "Unknown news cron error",
        event: "run_failed",
      });
      throw cause;
    } finally {
      const { error } = await client.rpc("release_cron_lock", {
        p_lock_key: "cron:news-ingestion",
        p_owner_token: ownerToken,
      });
      if (error) {
        writeStructuredLog("error", "NewsCron", {
          error: error.message,
          event: "lock_release_failed",
        });
      }
    }
  }

  private async entityTopics(limit: number, favoritesOnly: boolean) {
    const { data, error } = await this.supabase.getClient().rpc("get_news_ingestion_topics_v2", {
      p_limit: limit,
      p_favorites_only: favoritesOnly,
    });
    if (error) this.unavailable();
    const rows = ((data ?? []) as DataRow[]).slice(0, limit);
    const references = rows.map((row) => ({
      entityId: Number(row.entity_id),
      entityType: row.entity_type as "league" | "player" | "team",
    }));
    const resolved = await this.footballEntities.getMany(references, { recentLeagues: true });
    return references.flatMap(({ entityId, entityType }, index) => {
      const entity = resolved.get(`${entityType}:${entityId}`);
      if (!entity) return [];
      const topic = newsTopic(entity);
      if (!topic) return [];
      return [
        {
          entityId,
          ...topic,
          entityType,
          topicKey: String(rows[index]!.topic_key),
        },
      ];
    });
  }

  private async refusedTopics(topicKeys: string[], day: string) {
    const eligible = new Map<string, string>();
    if (!topicKeys.length) return eligible;
    const start = day + "T00:00:00.000Z";
    const end = new Date(Date.parse(start) + 86_400_000).toISOString();
    const { data, error, count } = await this.supabase
      .getClient()
      .from("news_ingestion_runs")
      .select("correlation_id,topic_key,status,error_code", { count: "exact" })
      .in("topic_key", topicKeys)
      .gte("created_at", start)
      .lt("created_at", end)
      .order("created_at", { ascending: false })
      .order("correlation_id", { ascending: false })
      .limit(1000);
    // A truncated history may hide a successful run. Never guess about paid work.
    if (error || !data || count !== data.length) this.unavailable();
    const blocked = new Set<string>();
    for (const row of data) {
      if (row.status !== "failed" || !refused.has(row.error_code)) {
        blocked.add(row.topic_key);
        eligible.delete(row.topic_key);
      } else if (!blocked.has(row.topic_key) && !eligible.has(row.topic_key)) {
        eligible.set(row.topic_key, row.correlation_id);
      }
    }
    return eligible;
  }

  private async reconcileNewsFanouts(): Promise<number> {
    const { data, error } = await this.supabase
      .getClient()
      .from("news_articles")
      .select("id")
      .eq("status", "published")
      .not("headline", "imatch", emptySearchHeadline)
      .gte("importance", 85)
      .gte("discovered_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString())
      .order("discovered_at", { ascending: false })
      .limit(100);
    if (error) this.unavailable();
    let queued = 0;
    for (const row of data ?? []) {
      try {
        await this.notifications.stageNewsNotifications(String(row.id));
        queued += 1;
      } catch (cause) {
        writeStructuredLog("warn", "NewsCron", {
          articleId: row.id,
          error:
            cause instanceof Error ? cause.message : "Unknown notification reconciliation error",
        });
      }
    }
    return queued;
  }

  private authorize(authorization?: string): void {
    const secret = this.config.get("CRON_SECRET", { infer: true });
    if (!secret || !authorization || !secureEqual(authorization, `Bearer ${secret}`)) {
      throw new UnauthorizedException("Invalid cron authorization");
    }
  }

  private unavailable(): never {
    throw new ServiceUnavailableException("News ingestion scheduler is unavailable");
  }
}
