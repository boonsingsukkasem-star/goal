// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import MatchPage from "./page";

const api = vi.hoisted(() => ({ related: vi.fn(), refresh: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: api.refresh }) }));
vi.mock("./match-workspace", () => ({
  MatchWorkspace: ({ children }: { children: React.ReactNode }) => children,
  MatchHero: () => null,
}));
vi.mock("./match-community-panel", () => ({ MatchCommunityPanel: () => null }));
vi.mock("./live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/api", () => ({
  goalApi: () => ({
    getFootballFixture: async () => ({ id: 42, participants: [], state: { code: "FT" } }),
    getAiMatchAnalysis: async () => null,
    listMatchRelatedNews: api.related,
  }),
}));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.related.mockReset();
  api.refresh.mockReset();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

async function render(newsLanguage?: string, fixtureId = "42", language?: string) {
  await act(async () =>
    root.render(
      await MatchPage({
        params: Promise.resolve({ fixtureId }),
        searchParams: Promise.resolve({ newsLanguage, language }),
      }),
    ),
  );
}

it("defaults to the alert language but honors a separate news choice", async () => {
  api.related.mockResolvedValue({ data: [] });
  await render(undefined, "42", "en");
  expect(api.related).toHaveBeenLastCalledWith(42, { language: "en", limit: 4 });
  await render("th", "42", "en");
  expect(api.related).toHaveBeenLastCalledWith(42, { language: "th", limit: 4 });
});

it("loads related news with the resolved match ID when opening an archived URL", async () => {
  api.related.mockResolvedValueOnce({ data: [] });
  await render("en", "7");
  expect(api.related).toHaveBeenCalledWith(42, { language: "en", limit: 4 });
  expect(document.querySelector('a[href="/match/42#related-news"]')).toBeTruthy();
});

it("requests only Thai by default and distinguishes transport failure from a genuine empty response", async () => {
  api.related.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ data: [] });
  await render();
  expect(api.related).toHaveBeenCalledExactlyOnceWith(42, { language: "th", limit: 4 });
  expect(document.body.textContent).toContain("โหลดข่าวที่เกี่ยวข้องไม่สำเร็จ");
  expect(document.body.textContent).not.toContain("ยังไม่มีข่าว");
  await act(async () => document.querySelector("button")!.click());
  expect(api.refresh).toHaveBeenCalledOnce();
  await render();
  expect(document.body.textContent).toContain("ยังไม่มีข่าวที่เชื่อมกับแมตช์นี้");
  expect(document.querySelector('a[href="/match/42?newsLanguage=en#related-news"]')).toBeTruthy();
});

it("keeps English on the related-news view and warns about delayed and unavailable updates", async () => {
  api.related
    .mockResolvedValueOnce({
      feedStatus: "stale",
      data: [
        {
          id: "0198b135-d9d0-7000-8000-000000000001",
          discoveredAt: "2026-08-17T00:00:00Z",
          headline: "Match report",
          language: "en",
          sources: [],
          summaryBullets: [],
          primaryUrl: "https://example.com/report",
        },
      ],
    })
    .mockResolvedValueOnce({ feedStatus: "unavailable", data: [] });
  await render("en");
  expect(api.related).toHaveBeenCalledExactlyOnceWith(42, { language: "en", limit: 4 });
  expect(document.body.textContent).toContain("News updates are delayed");
  expect(document.querySelector('a[href="/news?language=en"]')).toBeTruthy();
  const href = document.querySelector("article h2 a, h2 a")!.getAttribute("href")!;
  expect(href).toContain("fixtureId=42");
  expect(href).toContain("language=en");
  await render("en");
  expect(document.body.textContent).toContain("temporarily unavailable");
  expect(document.body.textContent).not.toContain("No related news");
});
