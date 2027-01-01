// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import HomePage from "./page";

const api = vi.hoisted(() => ({
  listFootballFixtures: vi.fn(),
  getAiMatchAnalysis: vi.fn(),
  listFootballNews: vi.fn(),
  listTrendingFootballNews: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ goalApi: () => api }));
vi.mock("@/lib/api-browser", () => ({ configureGoalBrowserApi: vi.fn() }));
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const story = {
  id: "0198b135-d9d0-7000-8000-000000000001",
  discoveredAt: "2026-11-01T21:07:00.000Z",
  headline: "ข่าวฟุตบอลที่เก็บไว้",
  summary: "สรุปข่าวฟุตบอล",
  isBreaking: true,
  language: "th",
};
const other = {
  ...story,
  id: "0198b135-d9d0-7000-8000-000000000002",
  discoveredAt: "2026-10-01T10:00:00.000Z",
  headline: "ข่าวอีกเรื่อง",
};
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  api.listFootballFixtures.mockResolvedValue({ data: [], nextCursor: null });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
async function renderHome() {
  const page = await HomePage();
  await act(async () => root.render(page));
}

describe("Home football news", () => {
  it.each(["unavailable", "stale", "rejected"])(
    "dates saved articles when Trending is %s",
    async (issue) => {
      if (issue === "rejected")
        api.listTrendingFootballNews.mockRejectedValue(new Error("offline"));
      else api.listTrendingFootballNews.mockResolvedValue({ data: [], feedStatus: issue });
      api.listFootballNews.mockResolvedValue({ data: [story, other], feedStatus: "stale" });
      await renderHome();
      expect(api.listFootballNews).toHaveBeenCalledExactlyOnceWith({ language: "th", limit: 4 });
      expect(document.body.textContent).toContain("ข่าวที่บันทึกไว้");
      expect(document.body.textContent).not.toContain("Breaking");
      expect(document.body.textContent).not.toContain("Trending");
      expect(document.querySelector('a[href="/news?mode=latest"]')?.textContent).toContain(
        "ดูข่าวทั้งหมด",
      );
      for (const item of [story, other]) {
        const link = document.querySelector(`a[href="/news?mode=latest&articleId=${item.id}"]`);
        expect(link?.textContent).toContain(item.headline);
        expect(link?.querySelector("time")?.dateTime).toBe(item.discoveredAt);
      }
      expect(
        document.querySelector(`time[datetime="${story.discoveredAt}"]`)?.textContent,
      ).toContain("04:07");
    },
  );

  it("labels a current Latest page correctly when Trending is unavailable", async () => {
    api.listTrendingFootballNews.mockResolvedValue({ data: [], feedStatus: "unavailable" });
    api.listFootballNews.mockResolvedValue({ data: [story], feedStatus: "current" });
    await renderHome();
    expect(document.body.textContent).toContain("ข่าวล่าสุด");
    expect(document.body.textContent).not.toContain("ข่าวที่บันทึกไว้");
    expect(document.querySelector('a[href="/news?mode=latest"]')).not.toBeNull();
  });

  it("leaves working Trending alone and links back to the right tab", async () => {
    api.listTrendingFootballNews.mockResolvedValue({ data: [story], feedStatus: "current" });
    await renderHome();
    expect(api.listFootballNews).not.toHaveBeenCalled();
    expect(document.querySelector('a[href="/news?mode=trending"]')).not.toBeNull();
    expect(
      document.querySelector(`a[href="/news?mode=trending&articleId=${story.id}"]`),
    ).not.toBeNull();
    expect(document.body.textContent).toContain("Breaking");
  });

  it("distinguishes an empty ranking from an outage without fetching Latest", async () => {
    api.listTrendingFootballNews.mockResolvedValue({ data: [], feedStatus: "current" });
    await renderHome();
    expect(api.listFootballNews).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("ยังไม่มีข่าวเด่น");
    expect(document.body.textContent).not.toContain("ลองโหลดข่าวอีกครั้ง");
  });

  it.each(["unavailable", "rejected"])("offers retry if Latest is also %s", async (issue) => {
    api.listTrendingFootballNews.mockRejectedValue(new Error("offline"));
    if (issue === "rejected") api.listFootballNews.mockRejectedValue(new Error("offline"));
    else api.listFootballNews.mockResolvedValue({ data: [], feedStatus: "unavailable" });
    await renderHome();
    expect(document.body.textContent).toContain("ข่าวเด่นยังไม่พร้อมใช้งาน");
    const retry = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "ลองโหลดข่าวอีกครั้ง",
    );
    await act(async () => retry!.click());
    expect(refresh).toHaveBeenCalledOnce();
  });
});

it("looks beyond the first calendar page for today's next kickoff before reading AI", async () => {
  const played = {
    id: 1,
    state: { code: "FT" },
    startsAt: new Date(Date.now() - 3600000).toISOString(),
    participants: [],
    league: { id: 1, name: "League" },
    seasonId: 1,
    isLive: false,
  };
  const next = {
    ...played,
    id: 51,
    state: { code: "NS" },
    startsAt: new Date(Date.now() + 60000).toISOString(),
  };
  api.listFootballFixtures.mockImplementation(async (query) =>
    query.liveOnly
      ? { data: [], nextCursor: null }
      : query.status === "upcoming"
        ? { data: [next], nextCursor: null }
        : { data: [played], nextCursor: "more" },
  );
  api.listTrendingFootballNews.mockResolvedValue({ data: [], feedStatus: "current" });
  api.getAiMatchAnalysis.mockResolvedValue({ analysis: null });
  await renderHome();
  expect(api.listFootballFixtures.mock.calls.map(([q]) => q)).toContainEqual(
    expect.objectContaining({
      status: "upcoming",
      order: "asc",
      limit: 1,
      to: api.listFootballFixtures.mock.calls[0]![0].to,
    }),
  );
  expect(api.getAiMatchAnalysis.mock.calls.map(([id]) => id)).toEqual([51]);
  expect(document.querySelector("aside a")?.getAttribute("href")).toBe(
    "/match/51?tab=ai&language=th",
  );
});
