import type { INestApplication } from "@nestjs/common";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplication } from "../app-factory";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { SupabaseJwtService } from "../auth/supabase-jwt.service";
import { SupabaseUserService } from "../auth/supabase-user.service";

describe("Community favorites HTTP", () => {
  let app: INestApplication;
  const favorites = "/v1/community/me/favorites";
  const owner = "0198b135-d9d0-7000-8000-000000000001";
  const other = "0198b135-d9d0-7000-8000-000000000002";
  const writes = vi.fn();
  const saved = new Map<string, Set<number>>();
  const catalog = new Map([
    [1, "England"],
    [2, "Wales"],
  ]);

  // Only external I/O is replaced. Keep Nest routing, authorization, validation,
  // error mapping and Supabase query construction on the production code path.
  function client(token: string) {
    return createClient("https://test.invalid", "test-key", {
      accessToken: async () => token,
      global: {
        fetch: async (input, init) => {
          const { pathname, searchParams } = new URL(String(input));
          if (pathname.endsWith("/revoked_auth_sessions")) return Response.json([]);
          if (pathname.endsWith("/football_leagues")) {
            const id = searchParams.get("id");
            return Response.json(
              [...catalog]
                .filter(
                  ([key]) =>
                    id === "eq." + key || id?.slice(4, -1).split(",").includes(String(key)),
                )
                .map(([id, country_name]) => ({ id, country_name, name: "Premier League" })),
            );
          }
          if (pathname.endsWith("/rpc/set_user_favorite")) {
            const {
              p_user_id: user,
              p_entity_id: id,
              p_active: active,
            } = JSON.parse(String(init?.body));
            writes(user, id, active);
            if (user === other)
              return Response.json(
                { code: "P0001", message: "Favorite limit reached" },
                { status: 400 },
              );
            const items = saved.get(user) ?? new Set<number>();
            if (active) items.add(id);
            else items.delete(id);
            saved.set(user, items);
            return Response.json(null);
          }
          if (pathname.endsWith("/user_favorites")) {
            const id = searchParams.get("user_id")?.slice(3);
            if (!id || id !== token) return Response.json({ code: "42501" }, { status: 403 });
            return Response.json(
              [...(saved.get(id) ?? [])].map((entity_id) => ({
                entity_type: "league",
                entity_id,
                created_at: "2026-12-31T12:00:00Z",
              })),
            );
          }
          if (pathname.endsWith("/rpc/set_my_match_follow"))
            return Response.json(
              { code: "P0001", message: "Match follow limit reached" },
              { status: 400 },
            );
          throw new Error("Unexpected test request: " + pathname);
        },
      },
    });
  }
  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "nonprod");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SWAGGER_ENABLED", "false");
    app = await createApplication();
    await app.init();
    vi.spyOn(app.get(SupabaseJwtService), "verify").mockImplementation(async (token) => ({
      userId: token,
      accessToken: token,
      email: "member@example.invalid",
      expiresAt: 1800000000,
      providers: ["email"],
    }));
    vi.spyOn(app.get(SupabaseAdminService), "getClient").mockReturnValue(client("admin"));
    vi.spyOn(app.get(SupabaseUserService), "getClient").mockImplementation((principal) =>
      client(principal.accessToken),
    );
  });
  beforeEach(() => {
    saved.clear();
    writes.mockClear();
    catalog.set(2, "Wales");
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await app.close();
  });
  it("keeps two same-name leagues separate across accounts and deletes a missing reference", async () => {
    const http = request(app.getHttpServer());
    for (const id of [1, 2]) {
      const added = await http
        .put(favorites + "/league/" + id)
        .set("Authorization", "Bearer " + owner)
        .expect(200);
      expect(added.body).toEqual({ active: true, entityId: id, entityType: "league" });
    }
    const list = await http
      .get(favorites)
      .set("Authorization", "Bearer " + owner)
      .expect(200);
    expect(list.body.data).toMatchObject([
      { entityId: 1, country: "England" },
      { entityId: 2, country: "Wales" },
    ]);
    await http
      .get(favorites)
      .set("Authorization", "Bearer " + other)
      .expect(200, { data: [] });
    catalog.delete(2);
    const stale = await http
      .get(favorites)
      .set("Authorization", "Bearer " + owner)
      .expect(200);
    expect(stale.body.data[1]).toMatchObject({ entityId: 2, unavailable: true });
    await http
      .delete(favorites + "/league/2")
      .set("Authorization", "Bearer " + owner)
      .expect(200);
    const remaining = await http
      .get(favorites)
      .set("Authorization", "Bearer " + owner)
      .expect(200);
    expect(remaining.body.data).toEqual([list.body.data[0]]);
  });
  it("denies guests and rejects unsafe IDs before a write", async () => {
    const http = request(app.getHttpServer());
    await http.get(favorites).expect(401);
    await http.put(favorites + "/league/1").expect(401);
    for (const id of ["0", "-1", "9007199254740993", "1.5", "1e2"]) {
      await http
        .delete(favorites + "/league/" + id)
        .set("Authorization", "Bearer " + owner)
        .expect(400);
      await http
        .put(favorites + "/league/" + id)
        .set("Authorization", "Bearer " + owner)
        .expect(400);
    }
    expect(writes).not.toHaveBeenCalled();
  });
  it.each([
    [favorites + "/league/1", "FAVORITES_FULL"],
    ["/v1/community/me/follows/1", "MATCH_FOLLOWS_FULL"],
  ])("returns a distinct 429 for %s", async (path, code) => {
    const result = await request(app.getHttpServer())
      .put(path)
      .set("Authorization", "Bearer " + other)
      .send({})
      .expect(429);
    expect(result.body.error).toMatchObject({ code, requestId: expect.any(String) });
  });
});
