import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";

import { SupabaseAdminService } from "../auth/supabase-admin.service";

@Injectable()
export class ReadinessService {
  constructor(@Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService) {}

  async assertReady(): Promise<void> {
    if (!this.supabase.isConfigured) return;

    const client = this.supabase.getClient();
    const { error } = await client
      .from("profiles")
      .select("user_id", { count: "exact", head: true });
    if (error) {
      throw new ServiceUnavailableException("Database dependency is unavailable");
    }

    const now = Date.now();
    const { data: liveFixtures, error: freshnessError } = await client
      .from("football_fixtures")
      .select("provider_last_processed_at")
      .eq("is_live", true)
      .gte("starts_at", new Date(now - 6 * 3_600_000).toISOString())
      .lte("starts_at", new Date(now).toISOString())
      .order("provider_last_processed_at", { ascending: false, nullsFirst: false })
      .limit(1);
    if (freshnessError) {
      throw new ServiceUnavailableException("Football freshness dependency is unavailable");
    }
    if (!liveFixtures?.length) return;

    // A successful scan may have no matches to write. A calendar or detail
    // update, conversely, does not prove that the live feed is still polling.
    const { data: feed, error: feedError } = await client
      .from("football_feed_status")
      .select("plan,refresh_seconds,live_updated_at")
      .eq("id", true)
      .maybeSingle();
    if (feedError) {
      throw new ServiceUnavailableException("Football freshness dependency is unavailable");
    }
    const latest = feed?.live_updated_at ?? liveFixtures[0]?.provider_last_processed_at;
    const lastPoll = Date.parse(latest ?? "");
    // Free scans must wait for a one-hour quota lease before a new poll can finish.
    const maxAgeSeconds =
      feed?.plan === "free" ? 3_600 + 60 : Math.max(60, Math.min(300, feed?.refresh_seconds ?? 60));
    if (!Number.isFinite(lastPoll) || now - lastPoll > maxAgeSeconds * 1_000) {
      throw new ServiceUnavailableException("Live football data is stale");
    }
  }
}
