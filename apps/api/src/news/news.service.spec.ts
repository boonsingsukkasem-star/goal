import { BadRequestException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { NewsService } from "./news.service";

const id = "0198b135-d9d0-7000-8000-000000000001";

function setup(completed = false) {
  const articles = {
    data: [],
    error: null,
    eq: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
  };
  const runs = { ...articles, data: completed ? [{}] : [], gte: vi.fn().mockReturnThis() };
  const from = vi.fn((name: string) => (name === "news_articles" ? articles : runs));
  const service = new NewsService(
    {
      getClient: () => ({ from, rpc: vi.fn().mockResolvedValue({ data: [], error: null }) }),
    } as never,
    {} as never,
    { getFixtureSummariesByIds: vi.fn().mockResolvedValue([]) } as never,
    { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { articles, from, service };
}

describe("NewsService", () => {
  it("opens a notification by id in its original language and enforces publication rules", async () => {
    const { articles, service } = setup();
    const result = await service.listFeed({ articleId: id, limit: 1 });
    expect(result).toEqual({ data: [], nextCursor: null });
    expect(articles.eq).toHaveBeenCalledWith("id", id);
    expect(articles.eq).toHaveBeenCalledWith("status", "published");
    expect(articles.gt).toHaveBeenCalledWith("expires_at", expect.any(String));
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

  it("returns 404 for an absent fixture before requesting related news", async () => {
    const { service } = setup();
    await expect(service.getRelated(99)).rejects.toBeInstanceOf(NotFoundException);
  });
});
