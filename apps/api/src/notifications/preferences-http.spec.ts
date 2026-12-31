import type { INestApplication } from "@nestjs/common";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import { beforeAll, beforeEach, afterAll, describe, it, vi, expect } from "vitest";
import { createApplication } from "../app-factory";
import { SupabaseAdminService } from "../auth/supabase-admin.service";
import { SupabaseJwtService } from "../auth/supabase-jwt.service";
import { SupabaseUserService } from "../auth/supabase-user.service";

describe("Member notifications HTTP", () => {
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
  const inboxPath = "/v1/notifications";
  const readAt = "2026-12-31T11:00:00.000Z";
  const published = "2026-12-31T10:00:00.012345+00:00";
  const first = {
    id: "0198b135-d9d0-7000-8000-000000000005",
    category: "goal",
    fixture_id: 42,
    title: "Goal",
    body: "1-0",
    status: "sent",
    inbox_at: published,
    read_at: readAt,
  };
  const last = { ...first, id: "0198b135-d9d0-7000-8000-000000000004", read_at: null };
  const boundary =
    "(inbox_at.lt." + published + ",and(inbox_at.eq." + published + ",id.lt." + first.id + "))";
  let unread = true;
  let countFailed = false;
  const counts = vi.fn();

  // Exercise the HTTP DTO and the real Supabase client. Only identity verification
  // and the transport to the remote database are replaced.
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const id = new Headers(init?.headers).get("authorization")?.slice(7);
    if (url.pathname.endsWith("/revoked_auth_sessions")) return Response.json([]);
    if (!id || !prefs.has(id)) return Response.json({ code: "42501" }, { status: 403 });
    if (url.pathname.endsWith("/notifications") && url.searchParams.get("user_id") === "eq." + id) {
      const after = url.searchParams.get("or");
      if (init?.method === "HEAD") {
        counts(id, after, url.searchParams.get("read_at"), new Headers(init.headers).get("prefer"));
        if (countFailed) return new Response(null, { status: 503 });
        return new Response(null, {
          headers: { "content-range": "*/" + (id === owner && unread ? 1 : 0) },
        });
      }
      if (init?.method === "GET" && url.searchParams.get("order") === "inbox_at.desc,id.desc") {
        if (id !== owner) return Response.json([]);
        return Response.json([
          ...(after === boundary ? [] : [first]),
          { ...last, read_at: unread ? null : readAt },
        ]);
      }
    }
    if (url.pathname.endsWith("/rpc/mark_my_notification_read") && init?.method === "POST") {
      if (id !== owner || JSON.parse(String(init.body)).p_notification_id !== last.id)
        return Response.json(null);
      unread = false;
      return Response.json(readAt);
    }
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
    counts.mockClear();
    countFailed = false;
    unread = true;
    failSchedule = false;
    for (const id of [owner, second]) prefs.set(id, { ...defaults });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await app.close();
  });

  it("includes older unread items once and respects the owner and precise cursor after marking read", async () => {
    const http = request(app.getHttpServer());
    const list = (id: string, cursor?: string) =>
      http
        .get(inboxPath)
        .query({ limit: 1, cursor })
        .set("Authorization", "Bearer " + id)
        .expect(200);
    await http.get(inboxPath).expect(401);
    const page = await list(owner);
    expect(page.body).toMatchObject({ data: [{ id: first.id, readAt }], unreadCount: 1 });
    expect(counts).toHaveBeenCalledWith(owner, boundary, "is.null", "count=exact");
    expect((await list(second)).body).toEqual({ data: [], nextCursor: null, unreadCount: 0 });
    const more = await list(owner, page.body.nextCursor);
    expect(more.body).toMatchObject({ data: [{ id: last.id, readAt: null }], nextCursor: null });
    expect(counts).toHaveBeenCalledTimes(1);
    const mark = (id: string) =>
      http.put(inboxPath + "/" + last.id + "/read").set("Authorization", "Bearer " + id);
    await mark(second).expect(404);
    await mark(owner).expect(200);
    expect((await list(owner)).body.unreadCount).toBe(0);
    expect((await list(owner, page.body.nextCursor)).body.data[0].readAt).toBe(readAt);
  });

  it("keeps the inbox usable without an invented total when only the count fails", async () => {
    countFailed = true;
    const page = await request(app.getHttpServer())
      .get(inboxPath)
      .query({ limit: 1 })
      .set("Authorization", "Bearer " + owner)
      .expect(200);
    expect(counts).toHaveBeenCalledOnce();
    expect(page.body.data[0].id).toBe(first.id);
    expect(page.body).not.toHaveProperty("unreadCount");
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
