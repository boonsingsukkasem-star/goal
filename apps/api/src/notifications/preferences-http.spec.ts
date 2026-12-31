import type { INestApplication } from "@nestjs/common";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import { beforeAll, beforeEach, afterAll, describe, it, vi, expect } from "vitest";
import { createApplication } from "../app-factory";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { SupabaseJwtService } from "../auth/supabase-jwt.service";
import { SupabaseUserService } from "../auth/supabase-user.service";

describe("Notification preferences HTTP", () => {
  let app: INestApplication;
  const path = "/v1/notifications/preferences";
  const owner = "cb0462e0-bd23-4e9d-a31b-c086f59c6216";
  const second = "fb0462e0-bd23-4e9d-a31b-c086f59c6217";
  const defaults = {
    ai_context: true,
    allow_live_during_quiet_hours: false,
    goal: true,
    halftime_fulltime: true,
    kickoff_reminder: true,
    lineup: true,
    news_breaking: false,
    quiet_hours_enabled: true,
    quiet_hours_end: "07:30:00",
    quiet_hours_start: "22:30:00",
    red_card: true,
    substitution: false,
    timezone: "Asia/Bangkok",
    trending_news: false,
    yellow_card: false,
  };
  const prefs = new Map<string, typeof defaults>();
  const writes = vi.fn();
  let failSchedule = false;

  // Exercise the HTTP DTO and the real Supabase client. Only identity verification
  // and the transport to the remote database are replaced.
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const id = new Headers(init?.headers).get("authorization")?.slice(7);
    if (url.pathname.endsWith("/revoked_auth_sessions")) return Response.json([]);
    if (!id || !prefs.has(id)) return Response.json({ code: "42501" }, { status: 403 });
    if (
      init?.method === "GET" &&
      url.pathname.endsWith("/notification_preferences") &&
      url.searchParams.get("user_id") === "eq." + id
    )
      return Response.json([prefs.get(id)]);
    if (
      init?.method === "POST" &&
      url.pathname.endsWith("/rpc/update_my_notification_preferences")
    ) {
      const body = JSON.parse(String(init.body));
      writes(id, body);
      if (failSchedule)
        return Response.json({ code: "P0001", message: "private database error" }, { status: 400 });
      const saved = { ...prefs.get(id), ...body.p_patch };
      prefs.set(id, saved);
      return Response.json({
        preferences: { ...saved, user_id: id, timezone_is_manual: true },
        rescheduled: 0,
      });
    }
    throw new Error("Unexpected Supabase request " + url.pathname);
  };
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
    const client = (token: string) =>
      createClient("https://test.invalid", "test-key", {
        global: { fetch: transport },
        accessToken: async () => token,
      });
    vi.spyOn(app.get(SupabaseAdminService), "getClient").mockReturnValue(client("admin"));
    vi.spyOn(app.get(SupabaseUserService), "getClient").mockImplementation((principal) =>
      client(principal.accessToken),
    );
  });
  beforeEach(() => {
    writes.mockClear();
    failSchedule = false;
    for (const id of [owner, second]) prefs.set(id, { ...defaults });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await app.close();
  });

  it("saves a partial change once under the caller and keeps the other member's preferences unchanged", async () => {
    const http = request(app.getHttpServer());
    const result = await http
      .put(path)
      .set("Authorization", "Bearer " + owner)
      .send({ goal: false, quietHoursStart: "00:00", newsBreaking: true })
      .expect(200);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes).toHaveBeenCalledWith(owner, {
      p_patch: { goal: false, quiet_hours_start: "00:00", news_breaking: true },
    });
    expect(result.body).toMatchObject({
      goal: false,
      quietHoursStart: "00:00",
      quietHoursEnd: "07:30",
      newsBreaking: true,
    });
    expect(result.body).not.toHaveProperty("user_id");
    expect(result.body).not.toHaveProperty("timezone_is_manual");
    expect(
      (
        await http
          .get(path)
          .set("Authorization", "Bearer " + owner)
          .expect(200)
      ).body,
    ).toEqual(result.body);
    expect(
      (
        await http
          .get(path)
          .set("Authorization", "Bearer " + second)
          .expect(200)
      ).body,
    ).toMatchObject({ goal: true, quietHoursStart: "22:30", newsBreaking: false });
  });

  it("rejects unauthenticated, owner-changing and malformed requests before scheduling", async () => {
    const http = request(app.getHttpServer());
    await http.put(path).send({ goal: false }).expect(401);
    for (const body of [
      { user_id: second, goal: false },
      { goal: null },
      { quietHoursStart: "24:00" },
      { timezone: "Bad/Zone" },
    ])
      await http
        .put(path)
        .set("Authorization", "Bearer " + owner)
        .send(body)
        .expect(400);
    expect(writes).not.toHaveBeenCalled();
  });

  it("preserves the old values on failure and permits a retry without leaking database details", async () => {
    const http = request(app.getHttpServer());
    failSchedule = true;
    const save = () =>
      http
        .put(path)
        .set("Authorization", "Bearer " + owner)
        .send({ quietHoursEnabled: false });
    const result = await save().expect(503);
    expect(result.text).not.toContain("private database error");
    expect(
      (
        await http
          .get(path)
          .set("Authorization", "Bearer " + owner)
          .expect(200)
      ).body.quietHoursEnabled,
    ).toBe(true);
    failSchedule = false;
    expect((await save().expect(200)).body.quietHoursEnabled).toBe(false);
  });
});
