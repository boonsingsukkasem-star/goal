import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import {
  fanHeatmapResponseSchema,
  favoriteMutationResponseSchema,
  favoritesResponseSchema,
  matchFollowMutationResponseSchema,
  matchFollowsResponseSchema,
  personalizedFeedResponseSchema,
  type FavoriteEntityType,
} from "@goal-app/contracts";

import type { AuthPrincipal } from "../auth/auth-principal";
import { ResourceLimitException } from "../common/http/resource-limit.exception";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { SupabaseUserService } from "../auth/supabase-user.service";
import { FootballProviderEntityService } from "../football/football-provider-entity.service";
import { FootballReadService } from "../football/football-read.service";
import { NotificationsService } from "../notifications/notifications.service";

type DataRow = Record<string, unknown>;

@Injectable()
export class CommunityService {
  constructor(
    @Inject(SupabaseUserService) private readonly userData: SupabaseUserService,
    @Inject(SupabaseAdminService) private readonly adminData: SupabaseAdminService,
    @Inject(FootballProviderEntityService)
    private readonly entities: FootballProviderEntityService,
    @Inject(FootballReadService) private readonly football: FootballReadService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async listFavorites(principal: AuthPrincipal) {
    const client = this.userData.getClient(principal);
    const { data, error } = await client
      .from("user_favorites")
      .select("entity_type,entity_id,created_at")
      .eq("user_id", principal.userId)
      .order("created_at", { ascending: false });
    if (error) this.unavailable();
    const rows = (data ?? []) as DataRow[];
    const entities = await this.entities.getMany(
      rows.map((row) => ({
        entityId: Number(row.entity_id),
        entityType: row.entity_type as FavoriteEntityType,
      })),
      { recentLeagues: true, recentSquads: true },
    );
    return favoritesResponseSchema.parse({
      data: rows.map((row) => {
        const entityType = row.entity_type as FavoriteEntityType;
        const entityId = Number(row.entity_id);
        const entity = entities.get(`${entityType}:${entityId}`);
        const reference = {
          createdAt: new Date(String(row.created_at)).toISOString(),
          entityId,
          entityType,
        };
        // A deleted catalog entry still counts toward the member's limit.
        // Preserve its reference so it can be removed without a profile lookup.
        if (!entity)
          return {
            ...reference,
            unavailable: true,
            imageUrl: null,
            name: `${entityType} #${entityId}`,
          };
        if (entity.entityType === "player") {
          return {
            ...reference,
            imageUrl: entity.imageUrl,
            name: entity.displayName,
            ...(entity.recentSquad && { recentSquad: entity.recentSquad }),
            ...(entity.dateOfBirth && { birthYear: Number(entity.dateOfBirth.slice(0, 4)) }),
          };
        }
        return {
          ...reference,
          name: entity.name,
          imageUrl: entity.imageUrl,
          ...(entity.country && { country: entity.country }),
          ...(entity.entityType === "team" &&
            entity.recentLeague && { recentLeague: entity.recentLeague }),
        };
      }),
    });
  }

  async setFavorite(
    entityType: FavoriteEntityType,
    entityId: number,
    active: boolean,
    principal: AuthPrincipal,
  ) {
    if (active) await this.entities.get(entityType, entityId);
    const { error } = await this.adminData.getClient().rpc("set_user_favorite", {
      p_active: active,
      p_entity_id: entityId,
      p_entity_type: entityType,
      p_user_id: principal.userId,
    });
    if (error?.code === "P0001") {
      throw new ResourceLimitException("FAVORITES_FULL");
    }
    if (error) this.unavailable();
    return favoriteMutationResponseSchema.parse({ active, entityId, entityType });
  }

  async listFollows(principal: AuthPrincipal) {
    const { data, error } = await this.userData
      .getClient(principal)
      .from("match_follows")
      .select(
        "fixture_id,notifications_enabled,live_alerts_during_quiet_hours,created_at,updated_at",
      )
      .eq("user_id", principal.userId)
      .order("created_at", { ascending: false });
    if (error) this.unavailable();
    const rows = (data ?? []) as DataRow[];
    const fixtures = await this.football.getFixtureSummariesByIds(
      rows.map((row) => Number(row.fixture_id)),
    );
    const fixtureById = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
    return matchFollowsResponseSchema.parse({
      data: rows.flatMap((row) => {
        const fixtureId = Number(row.fixture_id);
        const fixture = fixtureById.get(fixtureId);
        return fixture ? [{ ...this.mapFollow(row), fixture }] : [];
      }),
    });
  }

  async setFollow(
    fixtureId: number,
    active: boolean,
    input: { liveAlertsDuringQuietHours?: boolean; notificationsEnabled?: boolean },
    principal: AuthPrincipal,
  ) {
    const { data, error } = await this.userData.getClient(principal).rpc("set_my_match_follow", {
      p_active: active,
      p_fixture_id: fixtureId,
      ...(input.liveAlertsDuringQuietHours !== undefined && {
        p_live_alerts_during_quiet_hours: input.liveAlertsDuringQuietHours,
      }),
      ...(input.notificationsEnabled !== undefined && {
        p_notifications_enabled: input.notificationsEnabled,
      }),
    });
    if (error?.code === "P0002") throw new NotFoundException("Fixture not found");
    if (error?.code === "P0001") {
      throw new ResourceLimitException("MATCH_FOLLOWS_FULL");
    }
    if (error) this.unavailable();
    const row = ((data ?? []) as DataRow[])[0];
    if (active && row?.notifications_enabled) {
      await this.notifications.scheduleFollowReminder(fixtureId);
    }
    return matchFollowMutationResponseSchema.parse({
      active,
      fixtureId,
      follow: row ? this.mapFollow(row) : null,
    });
  }

  async getPersonalizedFeed(limit: number, principal: AuthPrincipal) {
    const { data, error } = await this.userData.getClient(principal).rpc("get_my_fixture_feed", {
      p_limit: limit,
    });
    if (error) this.unavailable();
    const rows = (data ?? []) as DataRow[];
    const fixtures = await this.football.getFixtureSummariesByIds(
      rows.map((row) => Number(row.fixture_id)),
    );
    const signals = new Map(rows.map((row) => [Number(row.fixture_id), row]));
    return personalizedFeedResponseSchema.parse({
      data: fixtures.map((fixture) => {
        const row = signals.get(fixture.id);
        return { fixture, reasons: row?.reasons, favoritePlayerIds: row?.favorite_player_ids };
      }),
      generatedAt: new Date().toISOString(),
    });
  }

  async getFanHeatmap(fixtureId: number) {
    const [[fixture], totals] = await Promise.all([
      this.football.getFixtureSummariesByIds([fixtureId]),
      this.adminData.getClient().rpc("get_active_fixture_fan_totals", { p_fixture_id: fixtureId }),
    ]);
    if (!fixture) throw new NotFoundException("Fixture not found");
    if (totals.error) this.unavailable();
    const rows = (totals.data ?? []) as {
      team_id: number;
      supporters: number;
      updated_at: string;
    }[];
    const byTeam = new Map(rows.map((row) => [Number(row.team_id), row]));
    const supporters = fixture.participants.map(({ team }) =>
      Number(byTeam.get(team.id)?.supporters ?? 0),
    );
    const totalSupporters = supporters.reduce((sum, count) => sum + count, 0);
    const updatedAtValues = rows.map((row) => new Date(row.updated_at).getTime());
    return fanHeatmapResponseSchema.parse({
      fixtureId,
      teams: fixture.participants.map(({ team }, index) => ({
        percentage:
          totalSupporters === 0
            ? 0
            : Math.round(((supporters[index] ?? 0) / totalSupporters) * 1000) / 10,
        supporters: supporters[index] ?? 0,
        teamId: team.id,
      })),
      totalSupporters,
      updatedAt:
        updatedAtValues.length > 0 ? new Date(Math.max(...updatedAtValues)).toISOString() : null,
    });
  }

  async cheer(fixtureId: number, teamId: number, principal: AuthPrincipal) {
    const { error } = await this.userData.getClient(principal).rpc("cheer_for_my_fixture", {
      p_fixture_id: fixtureId,
      p_team_id: teamId,
    });
    if (error?.code === "P0002") {
      throw new NotFoundException("Team does not participate in this fixture");
    }
    if (error) this.unavailable();
    return this.getFanHeatmap(fixtureId);
  }

  private mapFollow(row: DataRow) {
    return {
      createdAt: new Date(String(row.created_at)).toISOString(),
      fixtureId: Number(row.fixture_id),
      liveAlertsDuringQuietHours: Boolean(row.live_alerts_during_quiet_hours),
      notificationsEnabled: Boolean(row.notifications_enabled),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    };
  }

  private unavailable(): never {
    throw new ServiceUnavailableException("Community data is unavailable");
  }
}
