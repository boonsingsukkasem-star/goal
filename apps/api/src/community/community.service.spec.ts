import { HttpException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { AuthPrincipal } from "../auth/auth-principal";
import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { SupabaseUserService } from "../auth/supabase-user.service";
import type { FootballProviderEntityService } from "../football/football-provider-entity.service";
import type { FootballReadService } from "../football/football-read.service";
import type { NotificationsService } from "../notifications/notifications.service";
import { CommunityService } from "./community.service";

const principal: AuthPrincipal = {
  accessToken: "user-access-token",
  email: "fan@example.com",
  expiresAt: 1_800_000_000,
  providers: ["email"],
  userId: "0198b135-d9d0-7000-8000-000000000001",
};

function service(
  rpc: ReturnType<typeof vi.fn>,
  userRows: unknown[] = [],
  entityGet: (entityType: string, entityId: number) => Promise<unknown> = vi
    .fn()
    .mockResolvedValue({
      entityType: "team",
      founded: null,
      id: 999,
      imageUrl: null,
      name: "Provider Team",
      shortCode: null,
    }),
  scheduleFollowReminder = vi.fn(),
) {
  const userQuery = {
    eq: vi.fn(() => userQuery),
    order: vi.fn().mockResolvedValue({ data: userRows, error: null }),
    select: vi.fn(() => userQuery),
  };
  const userData = {
    getClient: () => ({ from: vi.fn(() => userQuery), rpc }),
  } as unknown as SupabaseUserService;
  const adminData = {
    getClient: () => ({ rpc }),
  } as unknown as SupabaseAdminService;
  const football = {
    getFixture: vi.fn().mockResolvedValue({
      participants: [
        { location: "home", team: { id: 101, imageUrl: null, name: "Home" } },
        { location: "away", team: { id: 102, imageUrl: null, name: "Away" } },
      ],
    }),
    getFixtureSummariesByIds: vi.fn().mockResolvedValue([
      {
        awayScore: null,
        homeScore: null,
        id: 42,
        isLive: false,
        league: { id: 8, imageUrl: null, name: "Premier League" },
        name: "Home vs Away",
        participants: [
          {
            location: "home",
            team: { founded: null, id: 101, imageUrl: null, name: "Home", shortCode: "HOM" },
            winner: null,
          },
          {
            location: "away",
            team: { founded: null, id: 102, imageUrl: null, name: "Away", shortCode: "AWY" },
            winner: null,
          },
        ],
        seasonId: 9,
        startsAt: "2026-08-21T12:00:00.000Z",
        state: { code: "NS", id: 1, name: "Not started" },
      },
    ]),
  } as unknown as FootballReadService;
  const entities = {
    get: entityGet,
    getMany: vi.fn().mockImplementation(async (references) => {
      const result = new Map();
      for (const reference of references) {
        const entity = await entityGet(reference.entityType, reference.entityId);
        result.set(`${reference.entityType}:${reference.entityId}`, entity);
      }
      return result;
    }),
  } as unknown as FootballProviderEntityService;
  return new CommunityService(userData, adminData, entities, football, {
    scheduleFollowReminder,
  } as unknown as NotificationsService);
}

describe("CommunityService", () => {
  it("returns only the authenticated feed's matching favorite player IDs", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          fixture_id: 42,
          reasons: ["favorite_player", "followed_match"],
          favorite_player_ids: [22, 45],
        },
      ],
      error: null,
    });
    const result = await service(rpc).getPersonalizedFeed(20, principal);
    expect(rpc).toHaveBeenCalledWith("get_my_fixture_feed", { p_limit: 20 });
    expect(result.data).toMatchObject([
      {
        fixture: { id: 42 },
        favoritePlayerIds: [22, 45],
        reasons: ["favorite_player", "followed_match"],
      },
    ]);
  });
  it("does not misrepresent an unavailable member feed as an empty one", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST303" } });
    await expect(service(rpc).getPersonalizedFeed(20, principal)).rejects.toMatchObject({
      status: 503,
    });
  });
  it.each([
    [{}, {}],
    [{ notificationsEnabled: false }, { p_notifications_enabled: false }],
    [{ liveAlertsDuringQuietHours: true }, { p_live_alerts_during_quiet_hours: true }],
  ] as const)(
    "forwards only supplied follow settings for the authenticated caller (%j)",
    async (input, patch) => {
      const row = {
        fixture_id: 42,
        notifications_enabled: false,
        live_alerts_during_quiet_hours: true,
        created_at: "2026-08-21T10:00:00Z",
        updated_at: "2026-08-21T10:00:00Z",
      };
      const rpc = vi.fn().mockResolvedValue({ data: [row], error: null });
      const schedule = vi.fn();
      const result = await service(rpc, [], undefined, schedule).setFollow(
        42,
        true,
        input,
        principal,
      );
      expect(rpc).toHaveBeenCalledExactlyOnceWith("set_my_match_follow", {
        p_fixture_id: 42,
        p_active: true,
        ...patch,
      });
      expect(result.follow).toMatchObject({
        notificationsEnabled: false,
        liveAlertsDuringQuietHours: true,
      });
      expect(schedule).not.toHaveBeenCalled();
    },
  );

  it.each([
    [true, true, 1],
    [true, false, 0],
    [false, true, 0],
  ] as const)("schedules only enabled follows (%s, %s)", async (active, enabled, count) => {
    const row = {
      fixture_id: 42,
      notifications_enabled: enabled,
      live_alerts_during_quiet_hours: false,
      created_at: "2026-08-21T10:00:00Z",
      updated_at: "2026-08-21T10:00:00Z",
    };
    const rpc = vi.fn().mockResolvedValue({ data: active ? [row] : [], error: null });
    const schedule = vi.fn();
    await service(rpc, [], undefined, schedule).setFollow(
      42,
      active,
      { notificationsEnabled: enabled },
      principal,
    );
    expect(schedule).toHaveBeenCalledTimes(count);
    if (count) expect(schedule).toHaveBeenCalledWith(42);
  });

  it("hydrates favorite display fields from the football catalog", async () => {
    const result = await service(vi.fn(), [
      {
        created_at: "2026-09-07T10:00:00.000Z",
        entity_id: 999,
        entity_type: "team",
      },
    ]).listFavorites(principal);

    expect(result.data).toEqual([
      {
        createdAt: "2026-09-07T10:00:00.000Z",
        entityId: 999,
        entityType: "team",
        imageUrl: null,
        name: "Provider Team",
      },
    ]);
  });

  it("keeps catalog context and allows removing a missing favorite without a profile", async () => {
    const rows = ["league", "team", "player", "team"].map((entity_type, index) => ({
      created_at: "2026-09-07T10:00:00.000Z",
      entity_type,
      entity_id: index + 1,
    }));
    const recentLeague = { name: "Premier League", country: "Belarus" };
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({
        entityType: "league",
        id: 1,
        name: "Premier League",
        country: "England",
        imageUrl: null,
      })
      .mockResolvedValueOnce({
        entityType: "team",
        id: 2,
        name: "Arsenal",
        recentLeague,
        imageUrl: null,
      })
      .mockResolvedValueOnce({
        entityType: "player",
        id: 3,
        displayName: "Alex",
        dateOfBirth: "1998-10-02",
        recentSquad: "Fulham",
        imageUrl: null,
      })
      .mockResolvedValueOnce(undefined);
    const { data } = await service(vi.fn(), rows, resolve).listFavorites(principal);
    expect(data).toMatchObject([
      { entityId: 1, country: "England" },
      { entityId: 2, recentLeague },
      { entityId: 3, birthYear: 1998, recentSquad: "Fulham" },
      { entityId: 4, entityType: "team", unavailable: true, imageUrl: null },
    ]);
    expect(data[2]).not.toHaveProperty("dateOfBirth");
  });
  it("maps only anonymous aggregate supporter totals", async () => {
    const rpc = vi.fn().mockResolvedValue({
      error: null,
      data: [
        { supporters: 6, team_id: 101, updated_at: "2026-08-16T04:00:00.000Z" },
        { supporters: 4, team_id: 102, updated_at: "2026-08-16T04:00:00.000Z" },
      ],
    });
    const result = await service(rpc).getFanHeatmap(42);
    expect(rpc).toHaveBeenCalledWith("get_active_fixture_fan_totals", { p_fixture_id: 42 });
    expect(result).toMatchObject({
      totalSupporters: 10,
      teams: [{ percentage: 60 }, { percentage: 40 }],
    });
    expect(result.teams[0]).not.toHaveProperty("userId");
  });

  it("clears the totals after the last five-minute presence expires", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    expect(await service(rpc).getFanHeatmap(42)).toMatchObject({
      totalSupporters: 0,
      teams: [
        { supporters: 0, percentage: 0 },
        { supporters: 0, percentage: 0 },
      ],
      updatedAt: null,
    });
  });

  it("does not report empty stands when the aggregate query fails", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "P0001" } });
    await expect(service(rpc).getFanHeatmap(42)).rejects.toMatchObject({ status: 503 });
  });

  it("turns provider-entity validation failures into a stable 404", async () => {
    const rpc = vi.fn();
    const entityGet = vi.fn().mockRejectedValue(new NotFoundException("Football entity not found"));
    await expect(
      service(rpc, [], entityGet).setFavorite("team", 999, true, principal),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns a stable 429 when the account favorite cap is reached", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "P0001" } });
    const result = service(rpc).setFavorite("team", 999, true, principal);
    await expect(result).rejects.toBeInstanceOf(HttpException);
    await expect(result).rejects.toMatchObject({ status: 429 });
  });

  it("validates a favorite against the catalog and stores its reference", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    const entityGet = vi.fn().mockResolvedValue({
      entityType: "team",
      founded: null,
      id: 999,
      imageUrl: null,
      name: "Provider Team",
      shortCode: null,
    });

    await service(rpc, [], entityGet).setFavorite("team", 999, true, principal);

    expect(entityGet).toHaveBeenCalledWith("team", 999);
    expect(rpc).toHaveBeenCalledWith("set_user_favorite", {
      p_active: true,
      p_entity_id: 999,
      p_entity_type: "team",
      p_user_id: principal.userId,
    });
  });

  it("allows favorite removal without a provider lookup", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    const entityGet = vi.fn();

    await service(rpc, [], entityGet).setFavorite("team", 999, false, principal);

    expect(entityGet).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "set_user_favorite",
      expect.objectContaining({ p_active: false, p_user_id: principal.userId }),
    );
  });

  it("hydrates followed matches with fixture data required by the clients", async () => {
    const result = await service(vi.fn(), [
      {
        created_at: "2026-08-21T10:00:00.000Z",
        fixture_id: 42,
        live_alerts_during_quiet_hours: false,
        notifications_enabled: true,
        updated_at: "2026-08-21T10:00:00.000Z",
      },
    ]).listFollows(principal);

    expect(result.data[0]).toMatchObject({
      fixture: { id: 42, name: "Home vs Away" },
      fixtureId: 42,
      notificationsEnabled: true,
    });
  });
});
