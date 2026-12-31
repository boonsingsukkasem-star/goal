import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { FootballProviderEntityService } from "./football-provider-entity.service";
import { FootballExploreService } from "./football-explore.service";
import { FootballComparisonCatalogService } from "./football-comparison-catalog.service";

function setup(rows: object[]) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => Response.json(rows));
  const client = createClient("https://example.invalid", "test-only", {
    global: { fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const request = vi.fn().mockRejectedValue(new Error("quota"));
  const entities = new FootballProviderEntityService(
    { getClient: () => client } as never,
    { request } as never,
  );
  return {
    fetch,
    request,
    explore: new FootballExploreService(entities),
    compare: new FootballComparisonCatalogService(entities),
  };
}

describe("bilingual football lookup", () => {
  it.each(["แมนยู", "แมนฯ ยูไนเต็ด", "แมนเชสเตอร์ ยูไนเต็ด", "Man Utd", "MUFC"])(
    "matches %s from saved clubs without querying other categories",
    async (q) => {
      const { fetch, request, explore } = setup([
        { id: 21, name: "Manchester United", country_name: "England" },
      ]);
      const page = await explore.explore({ q });
      expect(page).toMatchObject({
        data: [{ id: 21, entityType: "team", name: "Manchester United" }],
        query: q,
        unavailableTypes: [],
        message: null,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const url = new URL(String(fetch.mock.calls[0]?.[0]));
      expect(url.pathname).toBe("/rest/v1/football_teams");
      expect(url.searchParams.get("name")).toContain("Manchester United");
      expect(url.searchParams.get("api_football_id")).toBe("not.is.null");
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("ranks the English competition for a Thai Premier League search", async () => {
    const { fetch, request, explore } = setup([
      { id: 5, name: "Premier League", country_name: "England" },
    ]);
    const page = await explore.explore({ q: "พรีเมียร์ลีก อังกฤษ" });
    expect(page.data).toMatchObject([{ entityType: "league", country: "England" }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const filter = new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("or");
    expect(filter).toContain("name.eq.Premier League,country_name.eq.England");
    expect(request).not.toHaveBeenCalled();
  });
  it.each([
    ["ยูฟ่า", "UEFA Champions League", "UEFA Europa League"],
    ["ไทยลีก", "Thai League 1", "Thai League 2"],
  ])("keeps all matching competitions for %s", async (q, a, b) => {
    const { fetch, request, explore } = setup([]);
    const page = await explore.explore({ q, types: "league" });
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.searchParams.get("or")).toContain("name.eq." + a + ",");
    expect(url.searchParams.get("or")).toContain("name.eq." + b + ",");
    expect(url.searchParams.get("or")).not.toContain("undefined");
    expect(url.searchParams.get("order")).toBe("name.asc,country_name.asc,id.asc");
    expect(page).toMatchObject({ data: [], message: null });
    expect(request).not.toHaveBeenCalled();
  });
  it.each([
    ["บาเยิร์น", "Bayern München"],
    ["โรม่า", "AS Roma"],
    ["บุรีรัมย์", "Buriram United"],
  ])("uses catalog spelling for %s", async (q, name) => {
    const { fetch, compare } = setup([]);
    await compare.list({ q, entityType: "team" });
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("name")).toContain(name);
  });
  it("keeps the original Thai cursor and consumes matching clubs in stable order", async () => {
    const { fetch, request, explore } = setup([
      { id: 2, name: "Manchester City", country_name: "England" },
      { id: 3, name: "Manchester United", country_name: "England" },
    ]);
    const first = await explore.explore({ q: "แมน", limit: 1 });
    expect(first.data[0]?.id).toBe(2);
    expect(first.nextCursor).toBeTruthy();
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.searchParams.get("name")).toContain("Manchester City");
    expect(url.searchParams.get("name")).toContain("Manchester United");
    expect(url.searchParams.get("order")).toBe("name.asc,id.asc");
    const cursor = first.nextCursor!;
    await expect(explore.explore({ q: "แมนยู", limit: 1, cursor })).rejects.toThrow(/cursor/);
    fetch.mockResolvedValueOnce(
      Response.json([{ id: 3, name: "Manchester United", country_name: "England" }]),
    );
    const second = await explore.explore({ q: "แมน", limit: 1, cursor });
    expect(new URL(String(fetch.mock.calls[1]?.[0])).searchParams.get("offset")).toBe("1");
    expect(second).toMatchObject({ data: [{ id: 3 }], nextCursor: null });
    expect(request).not.toHaveBeenCalled();
  });
  it.each(["เมสซี่", "เมสซี", "ลิโอเนล เมสซี่", "Lionel Messi"])(
    "also resolves %s in the comparison picker",
    async (q) => {
      const { fetch, request, compare } = setup([{ id: 98, display_name: "L. Messi" }]);
      const page = await compare.list({ q, entityType: "player" });
      expect(page).toMatchObject({
        query: q,
        source: "saved",
        data: [{ id: 98, entityType: "player", displayName: "L. Messi" }],
      });
      expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("display_name")).toContain(
        "L. Messi",
      );
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("paginates names shared by different teams and retains the comparison query", async () => {
    const { fetch, request, compare } = setup([
      { id: 4, name: "Arsenal", country_name: "Belarus" },
      { id: 9, name: "Arsenal", country_name: "England" },
    ]);
    const input = { entityType: "team", q: "อาร์เซนอล", perPage: 1 };
    const first = await compare.list(input);
    expect(first).toMatchObject({ data: [{ id: 4 }], hasMore: true, source: "saved" });
    fetch.mockResolvedValueOnce(
      Response.json([{ id: 9, name: "Arsenal", country_name: "England" }]),
    );
    const next = await compare.list({ ...input, page: 2, source: "saved" });
    expect(next).toMatchObject({
      data: [{ id: 9 }],
      query: input.q,
      hasMore: false,
      source: "saved",
    });
    expect(new URL(String(fetch.mock.calls[1]?.[0])).searchParams.get("offset")).toBe("1");
    expect(request).not.toHaveBeenCalled();
  });

  it("does not turn a temporary database failure into an empty result or a provider request", async () => {
    const { fetch, request, explore } = setup([]);
    fetch.mockImplementation(async () => Response.json({ message: "offline" }, { status: 500 }));
    await expect(explore.explore({ q: "ลิเวอร์พูล" })).rejects.toThrow(/temporarily unavailable/);
    expect(request).not.toHaveBeenCalled();
  });
  it("does not use provider quota for unknown Thai text or a mismatched filter", async () => {
    const { request, explore, compare } = setup([]);
    expect(await explore.explore({ q: "ทดสอบไม่มีชื่อ" })).toMatchObject({
      data: [],
      unavailableTypes: [],
      message: null,
    });
    expect(await compare.list({ q: "บุรีรัมย์", entityType: "player" })).toMatchObject({
      data: [],
      hasMore: false,
    });
    expect(request).not.toHaveBeenCalled();
  });
});
