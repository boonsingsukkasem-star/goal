import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { FootballFixturePage } from "@goal-app/contracts";
import { ConfigService } from "@nestjs/config";

import type { FixtureListQueryDto } from "./football.dto";
import {
  ApiFootballService,
  budgetRetrySeconds,
  secondsToBudgetReset,
} from "./provider/api-football.service";
import type { Environment } from "../config/environment";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";
import { claimCalendarDays, publishCalendarDay } from "./football-calendar";

function secureStringEqual(actual: string, expected: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(actual).digest(),
    createHash("sha256").update(expected).digest(),
  );
}

@Injectable()
export class FootballCronService {
  private readonly logger = new Logger("FootballCron");

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(VercelQueuePublisher) private readonly queue: VercelQueuePublisher,
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Optional() @Inject(ApiFootballService) private readonly provider?: ApiFootballService,
  ) {}

  // Public reads can only request the same bounded jobs as the daily watchdog.
  // Leave the DB lease in place until expiry, including on queue failures, so all
  // visitors and serverless instances share one provider budget.
  async refreshFeedIfDue(
    query: FixtureListQueryDto,
    feed: FootballFixturePage["feed"],
  ): Promise<boolean> {
    if (process.env.VERCEL_ENV !== "production" || query.cursor) return true;
    const now = new Date();
    const day = 86_400_000;
    const age = (stamp?: string | null) => (stamp ? now.getTime() - Date.parse(stamp) : Infinity);
    const blocked =
      feed?.issueCode === "plan" ||
      feed?.issueCode === "quota" ||
      feed?.issueCode === "daily_quota";
    const cadence =
      blocked || feed?.plan === "free"
        ? 3600
        : Math.min(
            300,
            Math.max(
              15,
              this.config.get("FOOTBALL_LIVE_INTERVAL_SECONDS", { infer: true }) ??
                feed?.refreshSeconds ??
                60,
            ),
          );
    const nearToday =
      (!query.from || Date.parse(query.from) <= now.getTime() + 3600_000) &&
      (!query.to || Date.parse(query.to) >= now.getTime() - day);
    const jobs: Promise<unknown>[] = [];
    const noScanToday =
      !feed?.liveUpdatedAt ||
      Date.parse(feed.liveUpdatedAt) < Math.floor(now.getTime() / day) * day;
    const newBudget = feed?.issueCode === "daily_quota" && noScanToday;
    if (nearToday && (newBudget || age(feed?.liveUpdatedAt) >= cadence * 1000)) {
      // The queue key and the scheduler lease must both allow the next probe.
      // The worker still permits only one actual Free scan per hour.
      const pendingReset = newBudget || (noScanToday && feed?.plan === "free" && !blocked);
      const interval =
        pendingReset && now.getUTCHours() === 0 ? budgetRetrySeconds(now.getTime()) : cadence;
      jobs.push(
        this.enqueueDue(
          "live",
          feed?.plan === "free" || feed?.issueCode === "daily_quota"
            ? Math.min(interval, secondsToBudgetReset(now.getTime()))
            : interval,
          () => this.publishLive(now, interval),
        ),
      );
    }
    // Probe subscription recovery with one live job before fanning out calendar jobs.
    if (!blocked && age(feed?.calendarUpdatedAt) >= day) {
      jobs.push(this.enqueueDue("calendar", 3600, () => this.publishDailyWindow(now)));
    } else if (!blocked && !query.liveOnly && feed?.missingCalendarDates?.length) {
      const dates = [...feed.missingCalendarDates];
      if (query.order === "desc") dates.reverse();
      jobs.push(
        claimCalendarDays(this.supabase, dates, 2).then((claimed) =>
          Promise.all(claimed.map((date) => publishCalendarDay(this.queue, date, now))),
        ),
      );
    }
    const results = await Promise.allSettled(jobs);
    for (const result of results) {
      if (result.status === "rejected") {
        this.logger.warn({
          operation: "football_refresh_schedule",
          error: result.reason instanceof Error ? result.reason.message : "Queue unavailable",
        });
        return false;
      }
    }
    return true;
  }

  private async enqueueDue(key: "live" | "calendar", ttl: number, publish: () => Promise<unknown>) {
    const { data: acquired, error } = await this.supabase.getClient().rpc("try_acquire_cron_lock", {
      p_lock_key: `football:refresh:${key}`,
      p_owner_token: randomUUID(),
      p_ttl_seconds: ttl,
    });
    if (error) throw new ServiceUnavailableException("Football refresh lease unavailable");
    if (acquired) await publish();
  }

  private async publishLive(now: Date, cadence: number) {
    const bucket = Math.floor(now.getTime() / (cadence * 1000));
    const result = await this.queue.publish(
      "football-sync",
      {
        correlationId: randomUUID(),
        mode: "scan",
        requestedAt: now.toISOString(),
        schemaVersion: 2,
        type: "sync-live-updates",
      },
      { idempotencyKey: `football-sync:live:${cadence}:${bucket}`, retentionSeconds: 3600 },
    );
    return { enqueued: true, messageId: result.messageId };
  }

  async enqueueLiveSync(
    authorization?: string,
  ): Promise<{ enqueued: boolean; messageId: string | null }> {
    this.authorize(authorization);
    return this.withLease<{ enqueued: boolean; messageId: string | null }>(
      "cron:football-live",
      55,
      { enqueued: false, messageId: null },
      () =>
        this.publishLive(
          new Date(),
          this.config.get("FOOTBALL_LIVE_INTERVAL_SECONDS", { infer: true }) ?? 60,
        ),
    );
  }

  async enqueueDailyFixtureWindow(
    authorization?: string,
  ): Promise<{ enqueued: boolean; messageId: string | null }> {
    this.authorize(authorization);
    const now = new Date();
    return this.withLease<{ enqueued: boolean; messageId: string | null }>(
      "cron:football-fixtures",
      300,
      { enqueued: false, messageId: null },
      () => this.publishDailyWindow(now),
    );
  }

  private publishDailyWindow(now: Date) {
    // Both 30-day calendar tabs use Bangkok dates while API-Football uses UTC.
    const margin = 31 * 86_400_000;
    return this.publishFixtureWindow(
      this.dateOnly(new Date(now.getTime() - margin)),
      this.dateOnly(new Date(now.getTime() + margin)),
      `football-sync:fixtures:${this.dateOnly(now)}`,
      63,
    );
  }

  async enqueueFixtureWindow(
    startDate: string,
    endDate: string,
    authorization?: string,
    idempotencyKey?: string,
  ): Promise<{ enqueued: boolean; messageId: string | null }> {
    this.authorize(authorization);
    return this.withLease<{ enqueued: boolean; messageId: string | null }>(
      `operation:football-fixtures:${startDate}:${endDate}`,
      300,
      { enqueued: false, messageId: null },
      () => this.publishFixtureWindow(startDate, endDate, idempotencyKey),
    );
  }

  private async publishFixtureWindow(
    startDate: string,
    endDate: string,
    idempotencyKey?: string,
    maxDays = 31,
  ): Promise<{ enqueued: boolean; messageId: string | null }> {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);
    const days = (end.getTime() - start.getTime()) / 86_400_000;
    if (
      !datePattern.test(startDate) ||
      !datePattern.test(endDate) ||
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      days < 0 ||
      this.dateOnly(start) !== startDate ||
      this.dateOnly(end) !== endDate ||
      days >= maxDays
    ) {
      throw new BadRequestException(
        `Fixture window must be a valid range of at most ${maxDays} days`,
      );
    }
    const now = new Date();
    const correlationId = randomUUID();
    const result = await this.queue.publish(
      "football-sync",
      {
        correlationId,
        endDate,
        requestedAt: now.toISOString(),
        schemaVersion: 2,
        startDate,
        type: "sync-fixture-window",
      },
      {
        idempotencyKey:
          idempotencyKey ?? `football-sync:fixtures:${startDate}:${endDate}:${correlationId}`,
        retentionSeconds: 24 * 60 * 60,
      },
    );
    return { enqueued: true, messageId: result.messageId };
  }

  async enqueueCurrentStandings(
    authorization?: string,
  ): Promise<{ enqueued: number; messageIds: (string | null)[]; skipped?: boolean }> {
    this.authorize(authorization);
    return this.withLease<{
      enqueued: number;
      messageIds: (string | null)[];
      skipped?: boolean;
    }>("cron:football-standings", 300, { enqueued: 0, messageIds: [], skipped: true }, async () => {
      const plan = await this.provider?.subscription();
      const { data, error } = await this.supabase
        .getClient()
        .from("football_seasons")
        .select("id")
        .eq("is_current", true)
        .eq("coverage->>standings", "true")
        .not("year", "is", null)
        .order("standings_checked_at", { ascending: true, nullsFirst: true })
        .limit(plan?.free ? 1 : 20);
      if (error) throw new ServiceUnavailableException("Current football seasons are unavailable");
      const day = this.dateOnly(new Date());
      const messageIds: (string | null)[] = [];
      for (const season of data ?? []) {
        const now = new Date();
        const result = await this.queue.publish(
          "football-sync",
          {
            correlationId: randomUUID(),
            requestedAt: now.toISOString(),
            schemaVersion: 2,
            seasonId: Number(season.id),
            type: "sync-standings",
          },
          {
            idempotencyKey: `football-sync:standings:${season.id}:${day}`,
            retentionSeconds: 24 * 60 * 60,
          },
        );
        messageIds.push(result.messageId);
      }
      return { enqueued: messageIds.length, messageIds };
    });
  }

  private authorize(authorization?: string): void {
    const secret = this.config.get("CRON_SECRET", { infer: true });
    if (!secret || !authorization || !secureStringEqual(authorization, `Bearer ${secret}`)) {
      throw new UnauthorizedException("Invalid cron authorization");
    }
  }

  private dateOnly(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private async withLease<T>(
    lockKey: string,
    ttlSeconds: number,
    skipped: T,
    action: () => Promise<T>,
  ): Promise<T> {
    const ownerToken = randomUUID();
    const client = this.supabase.getClient();
    const { data: acquired, error } = await client.rpc("try_acquire_cron_lock", {
      p_lock_key: lockKey,
      p_owner_token: ownerToken,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) throw new ServiceUnavailableException("Cron lease is unavailable");
    if (!acquired) return skipped;

    try {
      return await action();
    } finally {
      const { error: releaseError } = await client.rpc("release_cron_lock", {
        p_lock_key: lockKey,
        p_owner_token: ownerToken,
      });
      if (releaseError) {
        this.logger.error({
          error: "Cron lease could not be released",
          lockKey,
          ownerToken,
        });
      }
    }
  }
}
