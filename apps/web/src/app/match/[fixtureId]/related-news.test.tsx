// @vitest-environment jsdom
import { ApiRequestError } from "@goal-app/api-client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import MatchPage from "./page";
import MatchError from "./error";
import MissingMatch from "./not-found";

const api = vi.hoisted(() => ({
  related: vi.fn(),
  refresh: vi.fn(),
  fixture: vi.fn(),
  analysis: vi.fn(),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: api.refresh }),
  useSearchParams: () => new URLSearchParams(window.location.search),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("./match-workspace", () => ({
  MatchWorkspace: ({ children }: { children: React.ReactNode }) => children,
  MatchHero: () => null,
}));
vi.mock("./match-community-panel", () => ({ MatchCommunityPanel: () => null }));
vi.mock("./live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/api", () => ({
  goalApi: () => ({
    getFootballFixture: api.fixture,
    getAiMatchAnalysis: api.analysis,
    listMatchRelatedNews: api.related,
  }),
}));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.related.mockReset();
  api.analysis.mockReset().mockResolvedValue(null);
  api.fixture.mockReset().mockResolvedValue({ id: 42, participants: [], state: { code: "FT" } });
  window.history.replaceState(null, "", "/match/42");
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
  expect(api.related).toHaveBeenLastCalledWith(
    42,
    { language: "en", limit: 4 },
    { signal: expect.anything() },
  );
  await render("th", "42", "en");
  expect(api.related).toHaveBeenLastCalledWith(
    42,
    { language: "th", limit: 4 },
    { signal: expect.anything() },
  );
});

it("loads related news with the resolved match ID when opening an archived URL", async () => {
  api.related.mockResolvedValueOnce({ data: [] });
  await render("en", "7");
  expect(api.related).toHaveBeenCalledWith(
    42,
    { language: "en", limit: 4 },
    { signal: expect.anything() },
  );
  expect(document.querySelector('a[href="/match/42#related-news"]')).toBeTruthy();
});

it("requests only Thai by default and distinguishes transport failure from a genuine empty response", async () => {
  api.related.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ data: [] });
  await render();
  expect(api.related).toHaveBeenCalledExactlyOnceWith(
    42,
    { language: "th", limit: 4 },
    { signal: expect.anything() },
  );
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
  expect(api.related).toHaveBeenCalledExactlyOnceWith(
    42,
    { language: "en", limit: 4 },
    { signal: expect.anything() },
  );
  expect(document.body.textContent).toContain("News updates are delayed");
  expect(document.querySelector('a[href="/news?language=en"]')).toBeTruthy();
  const href = document.querySelector("article h2 a, h2 a")!.getAttribute("href")!;
  expect(href).toContain("fixtureId=42");
  expect(href).toContain("language=en");
  await render("en");
  expect(document.body.textContent).toContain("temporarily unavailable");
  expect(document.body.textContent).not.toContain("No related news");
});

it("refetches the failed server page in the selected language", async () => {
  window.history.replaceState(null, "", "/match/42?language=en&tab=stats");
  const retry = vi.fn();
  await act(async () =>
    root.render(<MatchError retry={retry} error={new Error("internal reason")} />),
  );
  const button = document.querySelector("button")!;
  expect(button.textContent).toContain("Retry");
  expect(document.body.textContent).not.toContain("internal reason");
  await act(async () => button.click());
  expect(retry).toHaveBeenCalledOnce();
  expect(document.querySelector('a[href="/fixtures"]')).toBeTruthy();
});

it("distinguishes missing matches from a retryable outage and skips unrelated calls", async () => {
  const open = (fixtureId: string) =>
    MatchPage({ params: Promise.resolve({ fixtureId }), searchParams: Promise.resolve({}) });
  await expect(open("0")).rejects.toThrow("NOT_FOUND");
  expect(api.fixture).not.toHaveBeenCalled();
  api.fixture
    .mockRejectedValueOnce(new ApiRequestError("gone", 404))
    .mockRejectedValueOnce(new ApiRequestError("offline", 503));
  await expect(open("42")).rejects.toThrow("NOT_FOUND");
  await expect(open("42")).rejects.toThrow("offline");
  expect(api.analysis).not.toHaveBeenCalled();
  expect(api.related).not.toHaveBeenCalled();
});

it("starts related news before analysis settles and limits how long either can hold up the score", async () => {
  let finish!: () => void;
  api.analysis.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(null);
      }),
  );
  api.related.mockResolvedValue({ data: [] });
  const pending = MatchPage({
    params: Promise.resolve({ fixtureId: "42" }),
    searchParams: Promise.resolve({}),
  });
  await vi.waitFor(() => expect(api.analysis).toHaveBeenCalledOnce());
  try {
    expect(api.related).toHaveBeenCalledOnce();
    expect(api.related.mock.lastCall?.[2]?.signal).toBeDefined();
    expect(api.analysis.mock.lastCall?.[2]?.signal).toBeDefined();
  } finally {
    finish();
    await pending;
  }
});

it.each([
  ["th", "ไม่พบการแข่งขัน"],
  ["en", "Match not found"],
])("offers fixtures for a missing match in %s", async (language, title) => {
  window.history.replaceState(null, "", "/match/0?language=" + language);
  await act(async () => root.render(<MissingMatch />));
  expect(document.body.textContent).toContain(title);
  expect(document.querySelector("button")).toBeNull();
  expect(document.querySelector('a[href="/fixtures"]')).toBeTruthy();
});
