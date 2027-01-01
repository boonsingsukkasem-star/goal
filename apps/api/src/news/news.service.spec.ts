import { BadRequestException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { NewsService } from "./news.service";

const id = "0198b135-d9d0-7000-8000-000000000001";

function setup(completed = false, fixtureAvailable = false) {
  const articles = {
    data: [],
    error: null,
    eq: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
  };
  const runs = { ...articles, data: completed ? [{}] : [], gte: vi.fn().mockReturnThis() };
  const from = vi.fn((name: string) => (name === "news_articles" ? articles : runs));
  const rpc = vi.fn().mockResolvedValue({ status: 200, data: [], error: null });
  const memberRpc = vi.fn().mockResolvedValue({ data: [], error: null, status: 200 });
  const getClient = vi.fn(() => ({ rpc: memberRpc }));
  const service = new NewsService(
    {
      getClient: () => ({ from, rpc }),
    } as never,
    { getClient } as never,
    {
      getFixtureSummariesByIds: vi.fn().mockResolvedValue(fixtureAvailable ? [{ id: 42 }] : []),
    } as never,
    { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { articles, from, service, rpc, memberRpc, getClient };
}

describe("NewsService", () => {
  it("recovers a transient PostgREST JWT rejection on the read-only trending RPC", async () => {
    const { rpc, service } = setup(true);
    rpc.mockResolvedValueOnce({ status: 401, error: { code: "PGRST303" }, data: null });
    await expect(service.getTrending("en", 7)).resolves.toMatchObject({ data: [] });
    expect(rpc.mock.calls).toEqual(
      Array.from({ length: 2 }, () => ["get_trending_news_ids", { p_language: "en", p_limit: 7 }]),
    );
  });

  it.each([
    "match",
    "different citations",
    "ambiguous",
    "lookup failed",
    "no research id",
    "feed",
    "profile failure",
    "thai",
    "unpaired thai",
  ] as const)(
    "only links a published translation for a single story with identical sources (%s)",
    async (scenario) => {
      const { articles, from, service, rpc } = setup();
      const thai = scenario === "thai" || scenario === "unpaired thai";
      rpc.mockResolvedValue({
        status: 200,
        error: scenario === "profile failure" ? { code: "offline" } : null,
        data: [{ entity_type: "team", entity_id: 8, name: "Liverpool", country_name: "England" }],
      });
      const translationId = "0198b135-d9d0-7000-8000-000000000002";
      const primary = "https://example.com/report";
      const second = "https://example.com/quotes";
      const now = new Date().toISOString();
      Object.assign(articles, {
        data: [
          {
            id,
            primary_url: primary,
            headline: "Test",
            summary: "Summary",
            summary_bullets: ["Details"],
            discovered_at: now,
            updated_at: now,
            language: thai ? "th" : "en",
            category: "transfer",
            topic_key: "global:transfer",
            confidence: 0.9,
            importance: 70,
            is_breaking: false,
            search_response_id: scenario === "no research id" ? "" : "run-1",
          },
        ],
      });
      const candidate = {
        id: translationId,
        news_sources: [
          { url: scenario === "different citations" ? "https://example.com/another" : second },
          { url: primary },
        ],
      };
      const lookup = {
        ...articles,
        eq: vi.fn().mockReturnThis(),
        gt: vi.fn().mockReturnThis(),
        data:
          scenario === "unpaired thai"
            ? []
            : scenario === "ambiguous"
              ? [candidate, { ...candidate, id: "0198b135-d9d0-7000-8000-000000000003" }]
              : [candidate],
        error: scenario === "lookup failed" ? { code: "offline" } : null,
      };
      let count = 0;
      from.mockImplementation((name) => {
        if (name === "news_articles")
          return count++ === 0 ? articles : (lookup as unknown as typeof articles);
        return {
          ...articles,
          in: vi.fn().mockReturnThis(),
          data:
            name === "news_sources"
              ? [primary, second].map((url) => ({
                  article_id: id,
                  title: "Report",
                  domain: "example.com",
                  url,
                }))
              : [],
        } as unknown as typeof articles;
      });
      const page = await service.listFeed(
        scenario === "feed" ? { language: "en" } : { articleId: id },
      );
      expect(page.data[0]?.id).toBe(id);
      expect(page).not.toHaveProperty("search_response_id");
      if (scenario === "unpaired thai" || scenario === "feed") expect(rpc).not.toHaveBeenCalled();
      else
        expect(rpc).toHaveBeenCalledWith("get_news_headline_profiles", {
          p_article_id: thai ? translationId : id,
        });
      expect(page.data[0]?.entities).toEqual([]);
      if (["feed", "unpaired thai", "profile failure"].includes(scenario))
        expect(page.data[0]).not.toHaveProperty("headlineProfiles");
      else
        expect(page.data[0]).toHaveProperty("headlineProfiles", [
          { entityType: "team", entityId: 8, name: "Liverpool", country: "England" },
        ]);
      if (scenario === "match" || scenario === "profile failure" || scenario === "thai") {
        expect(page).toHaveProperty("translationId", translationId);
        for (const [field, value] of Object.entries({
          language: thai ? "en" : "th",
          status: "published",
          search_response_id: "run-1",
          topic_key: "global:transfer",
          primary_url: primary,
          category: "transfer",
        }))
          expect(lookup.eq).toHaveBeenCalledWith(field, value);
        expect(lookup.gt).toHaveBeenCalledWith("expires_at", expect.any(String));
      } else expect(page).not.toHaveProperty("translationId");
      if (scenario === "feed" || scenario === "no research id") expect(count).toBe(1);
    },
  );
  it("opens a notification by id in its original language and enforces publication rules", async () => {
    const { articles, service } = setup();
    const result = await service.listFeed({ articleId: id, limit: 1 });
    expect(result).toEqual({ data: [], nextCursor: null });
    expect(articles.eq).toHaveBeenCalledWith("id", id);
    expect(articles.eq).toHaveBeenCalledWith("status", "published");
    expect(articles.gt).toHaveBeenCalledWith("expires_at", expect.any(String));
    expect(articles.not).toHaveBeenCalledWith(
      "headline",
      "imatch",
      expect.stringContaining("ไม่พบ"),
    );
    expect(articles.eq).not.toHaveBeenCalledWith("language", expect.anything());
  });

  it("supports PostgREST timestamps with microseconds and an offset", async () => {
    const { articles, service } = setup();
    const discoveredAt = "2026-12-03T12:34:56.123456+00:00";
    const cursor = Buffer.from(JSON.stringify({ discoveredAt, id })).toString("base64url");
    await service.listFeed({ cursor });
    expect(articles.or).toHaveBeenCalledWith(
      `discovered_at.lt.${discoveredAt},and(discovered_at.eq.${discoveredAt},id.lt.${id})`,
    );
    await expect(service.listFeed({ cursor: "bad-cursor" })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each([
    [true, "current"],
    [false, "unavailable"],
  ] as const)(
    "distinguishes a successful empty run from missing updates",
    async (completed, expected) => {
      const { service } = setup(completed);
      await expect(service.listFeed({})).resolves.toMatchObject({ data: [], feedStatus: expected });
      await expect(service.getTrending()).resolves.toMatchObject({
        data: [],
        feedStatus: expected,
      });
    },
  );

  it.each([
    [new Date().toISOString(), "current"],
    ["2020-05-01T00:00:00.000Z", "stale"],
    [null, "unavailable"],
  ] as const)(
    "uses the latest story in the selected language for a quiet category (%s)",
    async (latest, expected) => {
      const { articles, from, service } = setup();
      const health = {
        ...articles,
        data: latest ? [{ discovered_at: latest }] : [],
        eq: vi.fn().mockReturnThis(),
      };
      from
        .mockImplementationOnce(() => articles)
        .mockImplementationOnce(() => health as typeof articles);
      await expect(
        service.listFeed({ language: "en", category: "transfer" }),
      ).resolves.toMatchObject({
        data: [],
        feedStatus: expected,
      });
      expect(health.eq).toHaveBeenCalledWith("language", "en");
      expect(health.eq).not.toHaveBeenCalledWith("category", expect.anything());
    },
  );

  it("returns 404 for an absent fixture before requesting related news", async () => {
    const { service } = setup();
    await expect(service.getRelated(99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    [true, "current"],
    [false, "unavailable"],
  ] as const)(
    "reports ingestion health independently from empty personalized and match feeds (%s)",
    async (completed, feedStatus) => {
      const { service } = setup(completed, true);
      await expect(service.getPersonalized("en", 8, {} as never)).resolves.toMatchObject({
        data: [],
        feedStatus,
      });
      await expect(service.getRelated(42)).resolves.toMatchObject({
        fixtureId: 42,
        data: [],
        feedStatus,
      });
    },
  );

  it.each([0, -1, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid related fixture id %s",
    async (id) => {
      await expect(setup().service.getRelated(id)).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});

const reader = {
  userId: "reader",
  accessToken: "opaque",
  email: "reader@example.com",
  providers: [],
  expiresAt: 2000000000,
};
it.each([
  ["P0002", 404],
  ["P0001", 429],
  ["PGRST303", 401],
  ["unexpected", 503],
] as const)("maps %s on a member open without replaying the write", async (code, expected) => {
  const { service, rpc, memberRpc, getClient } = setup();
  memberRpc.mockResolvedValueOnce({ error: { code }, status: code === "PGRST303" ? 401 : 400 });
  await expect(service.recordEngagement(id, reader)).rejects.toMatchObject({ status: expected });
  expect(getClient).toHaveBeenCalledWith(reader);
  expect(memberRpc).toHaveBeenCalledExactlyOnceWith("record_my_news_engagement", {
    p_article_id: id,
  });
  expect(rpc).not.toHaveBeenCalled();
});
it("requests a new session if the member token expires between the guard and news ranking", async () => {
  const { service, rpc, memberRpc } = setup();
  memberRpc.mockResolvedValueOnce({ error: { code: "PGRST303" }, status: 401 });
  await expect(service.getPersonalized("en", 20, reader)).rejects.toMatchObject({ status: 401 });
  expect(memberRpc).toHaveBeenCalledTimes(1);
  expect(rpc).not.toHaveBeenCalled();
});
