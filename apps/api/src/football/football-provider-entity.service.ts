import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  footballCatalogItemSchema,
  type FootballCatalogEntityType,
  type FootballCatalogItem,
} from "@goal-app/contracts";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { readWithJwtRetry } from "../auth/supabase-read";
import { catalogAliases } from "./football-aliases";
import { ApiFootballService } from "./provider/api-football.service";

type Row = Record<string, unknown>;
const tables = {
  league: "football_leagues",
  team: "football_teams",
  player: "football_players",
} as const;
export interface FootballProviderEntityPage {
  data: FootballCatalogItem[];
  hasMore: boolean;
  message: string | null;
  source?: "saved" | "provider";
}

type CatalogRequest = {
  page: number;
  perPage: number;
  query: string | null;
  source?: "saved" | "provider";
  offset?: number;
};

/** Catalog and routes expose GOAL IDs. Provider IDs never escape the ingestion boundary. */
@Injectable()
export class FootballProviderEntityService {
  constructor(
    @Inject(SupabaseAdminService) private readonly supabase: SupabaseAdminService,
    @Inject(ApiFootballService) private readonly provider: ApiFootballService,
  ) {}

  async list(
    kind: FootballCatalogEntityType,
    input: CatalogRequest,
  ): Promise<FootballProviderEntityPage> {
    const page = await this.readPage(kind, input);
    if (kind === "team") await this.addLeagueContext(page.data);
    if (kind === "player") await this.addSquadContext(page.data);
    return page;
  }

  private async addSquadContext(items: FootballCatalogItem[]) {
    const players = items.filter((item) => item.entityType === "player");
    for (let start = 0; start < players.length; start += 50) {
      const batch = players.slice(start, start + 50);
      // Context is optional. The ranking, pagination and IDs must survive a failed lookup.
      try {
        const { data, error } = await this.supabase
          .getClient()
          .rpc("football_player_recent_squads", { p_player_ids: batch.map((player) => player.id) });
        if (error || !Array.isArray(data)) continue;
        const names = new Map(data.map((row) => [Number(row.player_id), row.team_name]));
        for (const player of batch) {
          const name = names.get(player.id);
          if (typeof name === "string" && name.trim() && name.trim().length <= 160)
            player.recentSquad = name.trim();
        }
      } catch {
        continue;
      }
    }
  }

  private async addLeagueContext(items: FootballCatalogItem[]) {
    const ids = items.flatMap((item) =>
      item.entityType === "team" && !item.country ? [item.id] : [],
    );
    // The RPC accepts 50 IDs per call and a member may have 100 favorites.
    // Keep unrelated records usable if optional competition data is unavailable.
    const leagues = new Map<number, Row>();
    for (let start = 0; start < ids.length; start += 50) {
      const { data, error } = await this.supabase
        .getClient()
        .rpc("football_team_recent_leagues", { p_team_ids: ids.slice(start, start + 50) });
      if (error || !data?.length) continue;
      for (const row of data) leagues.set(Number(row.team_id), row);
    }
    for (const item of items) {
      const league = leagues.get(item.id);
      if (item.entityType === "team" && !item.country && typeof league?.league_name === "string") {
        item.recentLeague = {
          name: league.league_name,
          ...(typeof league.country_name === "string" && { country: league.country_name }),
        };
      }
    }
  }

  private async readPage(
    kind: FootballCatalogEntityType,
    input: CatalogRequest,
  ): Promise<FootballProviderEntityPage> {
    const client = this.supabase.getClient();
    const start = input.offset ?? (input.page - 1) * input.perPage;
    // Keep the caller's original spelling in cursors and API responses. Only
    // translate at the storage boundary, and never change a provider cursor.
    const names =
      input.query && input.source !== "provider" ? catalogAliases(kind, input.query) : null;
    if (names?.length === 0) return { data: [], hasMore: false, source: "saved", message: null };
    // The league catalog is synced in bulk. Searching it first supports country
    // qualifiers and avoids spending live-score quota on known competitions.
    if (!names && kind === "league" && input.query && input.source !== "provider") {
      const query = input.query;
      const { data, error } = await readWithJwtRetry("football_catalog", () =>
        client.rpc("search_football_leagues", {
          p_query: query,
          p_offset: start,
          p_limit: input.perPage + 1,
        }),
      );
      if (error) throw new ServiceUnavailableException("Football catalog is unavailable");
      if (data?.length || input.source === "saved" || query.length < 3) {
        return {
          data: (data ?? []).slice(0, input.perPage).map((row: Row) => this.map(kind, row)),
          hasMore: (data?.length ?? 0) > input.perPage,
          source: "saved",
          message: null,
        };
      }
    }
    const useSearch = !names && input.query && input.query.length >= 3;
    if (useSearch && input.source !== "saved") {
      try {
        return await this.search(kind, input);
      } catch (error) {
        // Never combine provider cursors with a differently ordered local page.
        if (input.page !== 1 || input.source === "provider" || error instanceof BadRequestException)
          throw error;
      }
    }
    const field = kind === "player" ? "display_name" : "name";
    const result = await readWithJwtRetry("football_catalog", () => {
      let query = client
        .from(tables[kind])
        .select("*")
        .not("api_football_id", "is", null)
        .order(field);
      if (kind === "league") query = query.order("country_name");
      query = query.order("id");
      if (names && kind === "league") {
        // Only static alias targets are interpolated into the PostgREST filter.
        const pairs = names.map((pair) => {
          const [title, country] = pair.split("|");
          return `and(name.eq.${title},country_name.eq.${country})`;
        });
        query = query.or(pairs.join(","));
      } else if (names) query = query.in(field, names);
      else if (input.query)
        query = query.ilike(field, `%${input.query.replace(/[\\%_]/g, "\\$&")}%`);
      return query.range(start, start + input.perPage);
    });
    if (result.error || (useSearch && !input.source && !result.data?.length))
      throw new ServiceUnavailableException("Football catalog is unavailable");
    return {
      data: (result.data ?? []).slice(0, input.perPage).map((row) => this.map(kind, row)),
      hasMore: (result.data?.length ?? 0) > input.perPage,
      message: useSearch ? "แสดงผลจากข้อมูลที่บันทึกไว้" : null,
      source: "saved",
    };
  }
  private async search(
    kind: FootballCatalogEntityType,
    input: CatalogRequest,
  ): Promise<FootballProviderEntityPage> {
    const client = this.supabase.getClient();
    const key = createHash("sha256")
      .update(`${kind}:${input.query!.trim().toLocaleLowerCase("en")}`)
      .digest("hex");
    type SearchPage = {
      entity_ids: number[];
      next_page: number;
      has_more: boolean;
      updated_at: string;
    };
    const read = async () => {
      const { data, error } = await client
        .from("football_catalog_searches")
        .select("entity_ids,next_page,has_more,updated_at")
        .eq("cache_key", key)
        .maybeSingle();
      if (error) throw new ServiceUnavailableException("Football search cache is unavailable");
      return data as SearchPage | null;
    };
    let cached = await read();
    const start = input.offset ?? (input.page - 1) * input.perPage;
    const firstRequest = input.page === 1 && input.source !== "provider";
    const expired = firstRequest && cached && Date.now() - Date.parse(cached.updated_at) > 300_000;
    if (
      !cached ||
      expired ||
      (cached.has_more && cached.entity_ids.length < start + input.perPage)
    ) {
      const owner = randomUUID();
      const { data: acquired, error } = await client.rpc("try_acquire_cron_lock", {
        p_lock_key: `api-football:search:${key}`,
        p_owner_token: owner,
        p_ttl_seconds: 30,
      });
      if (error) throw new ServiceUnavailableException("Football search is unavailable");
      if (acquired) {
        try {
          // Recheck after acquiring the shared lease to avoid repeating an already completed page.
          cached = await read();
          let refresh =
            firstRequest && cached && Date.now() - Date.parse(cached.updated_at) > 300_000;
          // A numbered client page must be full before its fixed offset can advance.
          // Bound provider usage even when upstream keeps returning empty batches.
          for (let batch = 0; batch < 3; batch += 1) {
            if (
              cached &&
              !refresh &&
              (!cached.has_more || cached.entity_ids.length >= start + input.perPage)
            )
              break;
            if (start > (cached?.entity_ids.length ?? 0))
              throw new BadRequestException("Load the preceding search page first");
            const page = !cached || refresh ? 1 : cached.next_page;
            const path =
              kind === "player" ? "players/profiles" : kind === "team" ? "teams" : "leagues";
            const result = await this.provider.request(
              path,
              {
                search: input.query!,
                ...(kind === "player" ? { page } : {}),
              },
              true,
            );
            const more =
              kind === "player" && (result.paging?.current ?? 1) < (result.paging?.total ?? 1);
            const saved = await client.rpc("store_football_catalog_page", {
              p_key: key,
              p_kind: kind,
              p_page: page,
              p_more: more,
              p_items: result.response,
            });
            if (saved.error)
              throw new ServiceUnavailableException("Football search could not be saved");
            cached = await read();
            if (!cached || cached.next_page <= page) break;
            refresh = false;
          }
        } finally {
          await client.rpc("release_cron_lock", {
            p_lock_key: `api-football:search:${key}`,
            p_owner_token: owner,
          });
        }
      }
    }
    if (!cached)
      throw new ServiceUnavailableException("Football search is refreshing; retry shortly");
    const ids = cached.entity_ids.slice(start, start + input.perPage);
    if (ids.length < input.perPage && cached.has_more)
      throw new ServiceUnavailableException("Football search is refreshing; retry shortly");
    const items = await this.getMany(ids.map((entityId) => ({ entityId, entityType: kind })));
    if (items.size !== ids.length)
      throw new ServiceUnavailableException("Football search is refreshing; retry shortly");
    return {
      data: ids.flatMap((id) => {
        const item = items.get(`${kind}:${id}`);
        return item ? [item] : [];
      }),
      hasMore: cached.has_more || cached.entity_ids.length > start + input.perPage,
      message: null,
      source: "provider",
    };
  }

  async get(kind: FootballCatalogEntityType, id: number): Promise<FootballCatalogItem> {
    const { data, error } = await this.supabase
      .getClient()
      .from(tables[kind])
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new ServiceUnavailableException("Football catalog is unavailable");
    if (!data) throw new NotFoundException("Football entity not found");
    return this.map(kind, data);
  }
  async getMany(
    references: Array<{ entityId: number; entityType: FootballCatalogEntityType }>,
    options?: { recentLeagues?: boolean; recentSquads?: boolean },
  ) {
    const output = new Map<string, FootballCatalogItem>();
    for (const kind of ["league", "team", "player"] as const) {
      const ids = [
        ...new Set(references.filter((r) => r.entityType === kind).map((r) => r.entityId)),
      ];
      if (!ids.length) continue;
      const { data, error } = await this.supabase
        .getClient()
        .from(tables[kind])
        .select("*")
        .in("id", ids);
      if (error) throw new ServiceUnavailableException("Football catalog is unavailable");
      for (const row of data ?? []) output.set(`${kind}:${row.id}`, this.map(kind, row));
    }
    const items = [...output.values()];
    await Promise.all([
      options?.recentLeagues && this.addLeagueContext(items),
      options?.recentSquads && this.addSquadContext(items),
    ]);
    return output;
  }
  private map(kind: FootballCatalogEntityType, row: Row) {
    return footballCatalogItemSchema.parse({
      entityType: kind,
      id: Number(row.id),
      imageUrl: row.image_url ?? null,
      ...(kind !== "player" && row.country_name ? { country: row.country_name } : {}),
      ...(kind === "player"
        ? { displayName: row.display_name, dateOfBirth: row.date_of_birth ?? null }
        : { name: row.name, shortCode: row.short_code ?? null }),
      ...(kind === "team" ? { founded: row.founded ?? null } : {}),
      ...(kind === "league" ? { type: row.type ?? null } : {}),
    });
  }
}
