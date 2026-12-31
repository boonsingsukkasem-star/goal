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

  async subscription() {
    if (this.planCache && Date.now() - this.planCache.checkedAt < 300_000) return this.planCache;
    if (Date.now() < this.accessBlockedUntil) {
      throw new ApiFootballRequestError("API-Football subscription is unavailable", 403);
    }
    this.planCheck ??= this.fetchSubscription().finally(() => {
      this.planCheck = undefined;
    });
    return this.planCheck;
  }

  private async fetchSubscription() {
    const key = this.config.get("API_FOOTBALL_API_KEY", { infer: true });
    if (!key) throw new ServiceUnavailableException("API-Football is not configured");
    const url = new URL(
      "status",
      `${this.config.get("API_FOOTBALL_BASE_URL", { infer: true }).replace(/\/$/, "")}/`,
    );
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
      checkedAt: Date.now(),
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

  async request(path: string, query: Record<string, string | number> = {}, onDemandDetail = false) {
    const key = this.config.get("API_FOOTBALL_API_KEY", { infer: true });
    if (!key) throw new ServiceUnavailableException("API-Football is not configured");
    if (Date.now() < this.blockedUntil)
      throw new ApiFootballRequestError(
        "API-Football quota cooldown",
        429,
        Math.ceil((this.blockedUntil - Date.now()) / 1000),
      );
    const plan = await this.subscription();
    // Apply the lower ceiling inside the same atomic reservation as every other
    // worker. Hourly scans can still use their three calls, including this hour.
    const reserve = onDemandDetail && plan.free ? 3 * (24 - new Date().getUTCHours()) : 0;
    if (plan.remaining <= 5 + reserve || plan.limit <= 5 + reserve)
      throw new ApiFootballRequestError(
        "API-Football daily quota reserve reached",
        429,
        Math.ceil(
          (Date.UTC(
            new Date().getUTCFullYear(),
            new Date().getUTCMonth(),
            new Date().getUTCDate() + 1,
          ) -
            Date.now()) /
            1000,
        ),
      );
    if (this.supabase) {
      const { data, error } = await this.supabase.getClient().rpc("reserve_api_football_request", {
        p_day: new Date().toISOString().slice(0, 10),
        p_limit: plan.limit - reserve,
        p_observed: plan.observed,
      });
      if (error) throw new ServiceUnavailableException("Football quota reservation is unavailable");
      if (!data)
        throw new ApiFootballRequestError("API-Football daily quota reserve reached", 429, 3600);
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
  async getFixture(providerId: number, onDemandDetail = false): Promise<ApiFootballFixture> {
    const data = this.fixtures(
      (await this.request("fixtures", { id: providerId }, onDemandDetail)).response,
    );
    if (!data[0]) throw new ApiFootballRequestError("Fixture not found", 404);
    if (data.length !== 1 || data[0].fixture.id !== providerId)
      throw new ApiFootballRequestError("Unexpected fixture identity", 502);
    return data[0];
  }
  async getFixtureDetails(
    providerIds: number[],
    onDemandDetail = false,
  ): Promise<ApiFootballFixture[]> {
    if (!providerIds.length) return [];
    const plan = await this.subscription();
    const unique = [...new Set(providerIds)];
    const ids = plan.free ? unique.slice(0, 20) : unique;
    if (plan.free && Date.now() < this.singleFixtureUntil)
      return [await this.getFixture(ids[0]!, onDemandDetail)];
    const output: ApiFootballFixture[] = [];
    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      if (batch.length === 1) {
        output.push(await this.getFixture(batch[0]!, onDemandDetail));
        continue;
      }
      try {
        const rows = this.fixtures(
          (await this.request("fixtures", { ids: batch.join("-") }, onDemandDetail)).response,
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
        if (onDemandDetail) return [await this.getFixture(ids[0]!, true)];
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
  async getStandings(league: number, season: number) {
    return (await this.request("standings", { league, season })).response;
  }
  async getLeagues() {
    return (await this.request("leagues", { current: "true" })).response;
  }
}
