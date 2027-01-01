import { Inject, Injectable, Logger, Optional, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SupabaseAdminService } from "../../auth/supabase-admin.service";
import type { Environment } from "../../config/environment";
import {
  apiFootballEnvelopeSchema,
  apiFootballFixtureSchema,
  type ApiFootballFixture,
} from "./api-football.schemas";

export class ApiFootballRequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiFootballRequestError";
  }
}
const dayMs = 86_400_000;
const budgetDay = (ms: number) => Math.floor(ms / dayMs);
const planCacheSeconds = 300;
export const dailyRequestReserve = 5;

export function secondsToBudgetReset(now = Date.now()) {
  return Math.ceil((dayMs - (now % dayMs)) / 1000);
}

// /status can still show the previous day's usage just after UTC midnight.
// During the first hour allow one new probe per subscription cache lifetime.
export function budgetRetrySeconds(now = Date.now()) {
  return now % dayMs < 3600_000 ? planCacheSeconds : secondsToBudgetReset(now);
}

export class ApiFootballDailyBudgetError extends ApiFootballRequestError {
  constructor(now = Date.now()) {
    super("API-Football daily quota reserve reached", 429, budgetRetrySeconds(now));
    this.name = "ApiFootballDailyBudgetError";
  }
}

export interface ApiFootballPage<T> {
  data: T[];
  hasMore: boolean;
}

@Injectable()
export class ApiFootballService {
  private readonly logger = new Logger("ApiFootball");
  private blockedUntil = 0;
  private singleFixtureUntil = 0;
  private planCache?: {
    free: boolean;
    checkedAt: number;
    remaining: number;
    limit: number;
    observed: number;
  };
  private planCheck?: ReturnType<ApiFootballService["fetchSubscription"]>;
  private accessBlockedUntil = 0;

  async subscription(): Promise<NonNullable<ApiFootballService["planCache"]>> {
    const now = Date.now();
    if (
      this.planCache &&
      now - this.planCache.checkedAt < planCacheSeconds * 1000 &&
      budgetDay(this.planCache.checkedAt) === budgetDay(now)
    )
      return this.planCache;
    if (Date.now() < this.accessBlockedUntil) {
      throw new ApiFootballRequestError("API-Football subscription is unavailable", 403);
    }
    this.planCheck ??= this.fetchSubscription().finally(() => {
      this.planCheck = undefined;
    });
    const plan = await this.planCheck;
    // A status call started before midnight can finish in the new budget day.
    // Concurrent callers share the replacement probe via planCheck.
    if (budgetDay(plan.checkedAt) !== budgetDay(Date.now())) return this.subscription();
    return plan;
  }

  private async fetchSubscription() {
    const key = this.config.get("API_FOOTBALL_API_KEY", { infer: true });
    if (!key) throw new ServiceUnavailableException("API-Football is not configured");
    const url = new URL(
      "status",
      `${this.config.get("API_FOOTBALL_BASE_URL", { infer: true }).replace(/\/$/, "")}/`,
    );
    const checkedAt = Date.now();
    const response = await fetch(url, {
      headers: { "x-apisports-key": key },
      signal: AbortSignal.timeout(8000),
    });
    const result = (await response.json()) as {
      errors?: Record<string, unknown>;
      response?: {
        subscription?: { plan?: string; active?: boolean };
        requests?: { current?: number; limit_day?: number };
      };
    };
    const fields = Object.keys(result.errors ?? {}).join(",");
    if (response.status === 429 || /rateLimit|requests|limit/i.test(fields)) {
      const retry = Number(response.headers.get("retry-after")) || 60;
      this.blockedUntil = Date.now() + retry * 1000;
      throw new ApiFootballRequestError("API-Football status rate limit", 429, retry);
    }
    if (response.status >= 500)
      throw new ApiFootballRequestError("API-Football status unavailable", response.status);
    if (!response.ok || fields || !result.response?.subscription?.active) {
      this.accessBlockedUntil = Date.now() + 300_000;
      throw new ApiFootballRequestError("API-Football subscription is unavailable", 403);
    }
    this.planCache = {
      free: result.response.subscription.plan === "Free",
      checkedAt,
      limit: result.response.requests?.limit_day ?? 100,
      observed: result.response.requests?.current ?? 0,
      remaining: Math.max(
        0,
        (result.response.requests?.limit_day ?? 100) - (result.response.requests?.current ?? 0),
      ),
    };
    return this.planCache;
  }
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Optional() @Inject(SupabaseAdminService) private readonly supabase?: SupabaseAdminService,
  ) {}

  async request(path: string, query: Record<string, string | number> = {}, onDemand = false) {
    const key = this.config.get("API_FOOTBALL_API_KEY", { infer: true });
    if (!key) throw new ServiceUnavailableException("API-Football is not configured");
    if (Date.now() < this.blockedUntil)
      throw new ApiFootballRequestError(
        "API-Football quota cooldown",
        429,
        Math.ceil((this.blockedUntil - Date.now()) / 1000),
      );
    let plan = await this.subscription();
    // Even a cache hit yields to the event loop before the atomic reservation.
    // Never submit an observation under a day different from its sample.
    let now = new Date();
    if (budgetDay(plan.checkedAt) !== budgetDay(now.getTime())) {
      plan = await this.subscription();
      now = new Date();
      if (budgetDay(plan.checkedAt) !== budgetDay(now.getTime()))
        throw new ServiceUnavailableException("Football quota day changed");
    }
    // Apply the lower ceiling inside the same atomic reservation as every other
    // worker. Hourly scans can still use their three calls, including this hour.
    const reserve = onDemand && plan.free ? 3 * (24 - now.getUTCHours()) : 0;
    const denied = () =>
      reserve
        ? new ApiFootballRequestError(
            "API-Football live allowance reserved",
            429,
            Math.ceil((3600_000 - (now.getTime() % 3600_000)) / 1000),
          )
        : new ApiFootballDailyBudgetError(now.getTime());
    if (Math.min(plan.remaining, plan.limit) <= dailyRequestReserve + reserve) throw denied();
    if (this.supabase) {
      const { data, error } = await this.supabase.getClient().rpc("reserve_api_football_request", {
        p_day: now.toISOString().slice(0, 10),
        p_limit: plan.limit - reserve,
        p_observed: plan.observed,
      });
      if (error) throw new ServiceUnavailableException("Football quota reservation is unavailable");
      if (!data) throw denied();
    }
    plan.remaining -= 1;
    const url = new URL(
      path.replace(/^\//, ""),
      `${this.config.get("API_FOOTBALL_BASE_URL", { infer: true }).replace(/\/$/, "")}/`,
    );
    Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, String(v)));
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { "x-apisports-key": key },
        signal: AbortSignal.timeout(this.config.get("API_FOOTBALL_TIMEOUT_MS", { infer: true })),
      });
    } catch {
      throw new ApiFootballRequestError("API-Football request timed out or failed", null);
    }
    const retry = Number(response.headers.get("retry-after")) || 60;
    if (!response.ok) {
      if (response.status === 429) this.blockedUntil = Date.now() + retry * 1000;
      throw new ApiFootballRequestError(
        `API-Football HTTP ${response.status}`,
        response.status,
        retry,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiFootballRequestError("API-Football returned invalid JSON", response.status);
    }
    const parsed = apiFootballEnvelopeSchema.safeParse(body);
    if (!parsed.success)
      throw new ApiFootballRequestError("API-Football response schema mismatch", response.status);
    // API-SPORTS also reports authentication, subscription and quota errors with HTTP 200.
    if (Object.keys(parsed.data.errors).length) {
      const fields = Object.keys(parsed.data.errors).join(",");
      const quota = /rateLimit|requests|limit/i.test(fields);
      if (quota) this.blockedUntil = Date.now() + retry * 1000;
      throw new ApiFootballRequestError(
        `API-Football application error (${fields})`,
        quota
          ? 429
          : /token|key|authentication/i.test(fields)
            ? 401
            : /plan|access/i.test(fields)
              ? 403
              : 422,
        retry,
      );
    }
    this.logger.debug({
      operation: path,
      results: parsed.data.results,
      remaining: response.headers.get("x-ratelimit-requests-remaining"),
    });
    return parsed.data;
  }

  private fixtures(values: unknown[]): ApiFootballFixture[] {
    return values.map((value) => apiFootballFixtureSchema.parse(value));
  }
  async getFixture(providerId: number, onDemand = false): Promise<ApiFootballFixture> {
    const data = this.fixtures(
      (await this.request("fixtures", { id: providerId }, onDemand)).response,
    );
    if (!data[0]) throw new ApiFootballRequestError("Fixture not found", 404);
    if (data.length !== 1 || data[0].fixture.id !== providerId)
      throw new ApiFootballRequestError("Unexpected fixture identity", 502);
    return data[0];
  }
  async getFixtureDetails(providerIds: number[], onDemand = false): Promise<ApiFootballFixture[]> {
    if (!providerIds.length) return [];
    const plan = await this.subscription();
    const unique = [...new Set(providerIds)];
    const ids = plan.free ? unique.slice(0, 20) : unique;
    if (plan.free && Date.now() < this.singleFixtureUntil)
      return [await this.getFixture(ids[0]!, onDemand)];
    const output: ApiFootballFixture[] = [];
    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      if (batch.length === 1) {
        output.push(await this.getFixture(batch[0]!, onDemand));
        continue;
      }
      try {
        const rows = this.fixtures(
          (await this.request("fixtures", { ids: batch.join("-") }, onDemand)).response,
        );
        const expected = new Set(batch);
        for (const row of rows) {
          if (!expected.delete(row.fixture.id))
            throw new ApiFootballRequestError("Unexpected fixture identity", 502);
          output.push(row);
        }
      } catch (error) {
        if (
          !plan.free ||
          !(error instanceof ApiFootballRequestError) ||
          ![403, 422].includes(error.status ?? 0)
        )
          throw error;
        this.singleFixtureUntil = Date.now() + 24 * 3600_000;
        this.logger.warn({ operation: "fixture_batch_restricted", status: error.status });
        if (onDemand) return [await this.getFixture(ids[0]!, true)];
        return output;
      }
    }
    return output;
  }
  async getInplayLivescores(): Promise<ApiFootballFixture[]> {
    const leagues = this.config.get("API_FOOTBALL_LEAGUE_IDS", { infer: true });
    return this.fixtures(
      (await this.request("fixtures", { live: leagues.length ? leagues.join("-") : "all" }))
        .response,
    );
  }
  async getFixturesPage(
    startDate: string,
    endDate: string,
    page = 1,
  ): Promise<ApiFootballPage<ApiFootballFixture>> {
    if (startDate !== endDate || page !== 1)
      throw new ApiFootballRequestError(
        "Fixture calendar requires a single date and is not paginated",
        null,
      );
    const leagues = this.config.get("API_FOOTBALL_LEAGUE_IDS", { infer: true });
    const data = this.fixtures(
      (await this.request("fixtures", { date: startDate, timezone: "UTC" })).response,
    );
    return {
      data: leagues.length ? data.filter((item) => leagues.includes(item.league.id)) : data,
      hasMore: false,
    };
  }
  async getStandings(league: number, season: number, onDemand = false) {
    return (await this.request("standings", { league, season }, onDemand)).response;
  }
  async getLeagues() {
    return (await this.request("leagues", { current: "true" })).response;
  }
}
