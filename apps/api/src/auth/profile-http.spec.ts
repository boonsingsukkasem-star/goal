import type { INestApplication } from "@nestjs/common";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import { beforeAll, beforeEach, afterAll, describe, it, vi, expect } from "vitest";
import { createApplication } from "../app-factory";
import { SupabaseAdminService } from "./supabase-admin.service";
import { SupabaseJwtService } from "./supabase-jwt.service";
import { SupabaseUserService } from "./supabase-user.service";

describe("PATCH /v1/me", () => {
  let app: INestApplication;
  const ownerId = "cb0462e0-bd23-4e9d-a31b-c086f59c6216";
  const initial = {
    user_id: ownerId,
    display_name: "Fan",
    locale: "th-TH",
    timezone: "Asia/Bangkok",
    avatar_url: "https://img.example/avatar",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-06-01T00:00:00.456789+00:00",
  };
  const fetchProfile = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchProfile.mockReset();
  });
  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "nonprod");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SWAGGER_ENABLED", "false");
    app = await createApplication();
    await app.init();
    vi.spyOn(app.get(SupabaseJwtService), "verify").mockResolvedValue({
      userId: ownerId,
      accessToken: "test",
      email: "fan@example.org",
      expiresAt: 1800000000,
      providers: ["email"],
    });
    vi.spyOn(app.get(SupabaseAdminService), "getClient").mockReturnValue(
      createClient("https://test.example", "test-key", {
        global: { fetch: async () => Response.json([]) },
        accessToken: async () => "test",
      }),
    );
    vi.spyOn(app.get(SupabaseUserService), "getClient").mockImplementation((principal) =>
      createClient("https://test.example", "test-key", {
        global: { fetch: fetchProfile },
        accessToken: async () => principal.accessToken,
      }),
    );
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await app.close();
  });
  function patch(body: object) {
    return request(app.getHttpServer())
      .patch("/v1/me")
      .set("Authorization", "Bearer test")
      .send({ ownerId, ...body });
  }
  it("checks edit preconditions, clears a photo and preserves the precise PostgREST filter", async () => {
    fetchProfile
      .mockResolvedValueOnce(Response.json([initial]))
      .mockResolvedValueOnce(Response.json([{ ...initial, avatar_url: null }]));
    const res = await patch({ avatarUrl: { before: initial.avatar_url, after: null } }).expect(200);
    expect(res.body).toMatchObject({
      id: ownerId,
      avatarUrl: null,
      displayName: "Fan",
      timezone: "Asia/Bangkok",
    });
    const [url, init] = fetchProfile.mock.calls[1]!;
    const params = new URL(String(url)).searchParams;
    expect(params.get("updated_at")).toBe("eq." + initial.updated_at);
    expect(params.get("user_id")).toBe("eq." + ownerId);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ avatar_url: null });
  });
  it("merges simultaneous changes to different fields if a competing write won the first update", async () => {
    const other = { ...initial, locale: "en-US", updated_at: "2026-06-01T00:00:00.456790+00:00" };
    fetchProfile
      .mockResolvedValueOnce(Response.json([initial]))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json([other]))
      .mockResolvedValueOnce(Response.json([{ ...other, display_name: "New" }]));
    const res = await patch({ displayName: { before: "Fan", after: "New" } }).expect(200);
    expect(res.body).toMatchObject({ locale: "en-US", displayName: "New" });
    expect(fetchProfile).toHaveBeenCalledTimes(4);
  });
  it("leaves a concurrent edit to the same field intact and rejects unrecognized fields", async () => {
    fetchProfile
      .mockResolvedValueOnce(Response.json([initial]))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json([{ ...initial, display_name: "Newer" }]));
    const res = await patch({ displayName: { before: "Fan", after: "Other" } }).expect(409);
    expect(res.body.error.code).toBe("CONFLICT");
    await patch({ locale: { before: "th-TH", after: "en-US" }, user_id: ownerId }).expect(400);
    expect(fetchProfile).toHaveBeenCalledTimes(3);
  });
});
