// @vitest-environment jsdom
import { ApiRequestError } from "@goal-app/api-client";
import type { NewsArticle } from "@goal-app/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getNewsPageData } from "./news-data";
import { NewsFeed } from "./news-feed";
import NewsPage from "./page";

const api = vi.hoisted(() => ({
  read: vi.fn(),
  personal: vi.fn(),
  getSession: vi.fn(),
  engage: vi.fn(),
  fixtures: vi.fn(),
  analysis: vi.fn(),
  trending: vi.fn(),
  refresh: vi.fn(),
  user: null as string | null,
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: api.refresh }) }));
vi.mock("@/lib/api-browser", () => ({
  configureGoalBrowserApi: () => ({ auth: { getSession: api.getSession } }),
}));
vi.mock("@/components/community/use-community-user", () => ({ useCommunityUser: () => api.user }));
vi.mock("@/lib/api", () => ({
  goalApi: () => ({
    listFootballNews: api.read,
    listTrendingFootballNews: api.trending,
    listFootballFixtures: api.fixtures,
    getAiMatchAnalysis: api.analysis,
  }),
}));
vi.mock("@goal-app/api-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listFootballNews: api.read,
  listMyFootballNews: api.personal,
  recordNewsEngagement: api.engage,
  listTrendingFootballNews: api.trending,
}));

const story: NewsArticle = {
  category: "transfer",
  confidence: 0.9,
  discoveredAt: "2026-08-17T00:00:00.000Z",
  entities: [],
  headline: "Transfer confirmed",
  id: "0198b135-d9d0-7000-8000-000000000001",
  importance: 70,
  isBreaking: true,
  language: "en",
  primaryUrl: "https://example.com/story",
  sources: [{ domain: "example.com", title: "Report", url: "https://example.com/story" }],
  summary: "Club confirms the signing",
  summaryBullets: ["New contract"],
  topicKey: "team:8",
  updatedAt: "2026-08-17T00:00:00.000Z",
};

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.user = null;
  api.engage.mockReset().mockResolvedValue({ recorded: true });
  api.getSession.mockReset().mockImplementation(async () => ({
    data: {
      session: api.user ? { user: { id: api.user }, access_token: "session-" + api.user } : null,
    },
  }));
  api.refresh.mockReset();
  api.read.mockReset().mockResolvedValue({ data: [], nextCursor: null });
  api.trending.mockReset().mockResolvedValue({ data: [], nextCursor: null });
  api.fixtures.mockReset().mockResolvedValue({ data: [] });
  api.analysis.mockReset().mockResolvedValue({ analysis: null });
  api.personal.mockReset().mockResolvedValue({ data: [] });
  window.history.replaceState(null, "", "/news?language=en");
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)!;
const link = (label: string) =>
  [...document.links].find((item) => item.textContent?.includes(label)) as HTMLAnchorElement;

it("keeps the chosen category across language switches, paging retries, and opening a story", async () => {
  api.read
    .mockResolvedValueOnce({ data: [story], nextCursor: "page-2" })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({
      data: [{ ...story, id: "2", headline: "Second story" }],
      nextCursor: null,
    });
  await act(async () => root.render(<NewsFeed language="en" />));
  expect(new URL(link("Sign in").href).searchParams.get("next")).toBe("/news?language=en");
  await act(async () => button("Transfers").click());
  expect(api.read).toHaveBeenCalledWith(
    expect.objectContaining({ category: "transfer", language: "en" }),
  );
  expect(link("ไทย").getAttribute("href")).toBe("/news?mode=transfer");
  expect(window.location.search).toBe("?language=en&mode=transfer");
  expect(new URL(link(story.headline).href).searchParams.get("articleId")).toBe(story.id);
  await act(async () => button("Load more stories").click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
  expect(document.body.textContent).toContain(story.headline);
  await act(async () => button("Load more stories").click());
  expect(api.read).toHaveBeenLastCalledWith(
    expect.objectContaining({ cursor: "page-2", category: "transfer", language: "en" }),
  );
  expect(link("Second story").getAttribute("href")).toContain("mode=transfer");
  expect(document.querySelector("[data-slot=card] time")?.textContent).toContain("Aug");
});

it("switches the same story between languages without losing a category or match", async () => {
  const thai = {
    ...story,
    id: "0198b135-d9d0-7000-8000-000000000002",
    language: "th",
    headline: "ข่าวย้ายทีม",
  };
  api.read
    .mockResolvedValueOnce({ data: [story], translationId: thai.id })
    .mockResolvedValueOnce({ data: [thai], translationId: story.id });
  await act(async () =>
    root.render(
      await NewsPage({ searchParams: Promise.resolve({ mode: "transfer", articleId: story.id }) }),
    ),
  );
  expect(link("ไทย").getAttribute("href")).toBe("/news?mode=transfer&articleId=" + thai.id);
  await act(async () =>
    root.render(
      await NewsPage({ searchParams: Promise.resolve({ fixtureId: "42", articleId: thai.id }) }),
    ),
  );
  expect(link("English").getAttribute("href")).toBe(
    "/news?language=en&articleId=" + story.id + "&fixtureId=42",
  );
  expect(document.body.textContent).toContain(thai.headline);
});

it("opens an English category by URL and returns to it after reading a summary", async () => {
  api.read.mockImplementation(async ({ category, articleId }) => ({
    data: category === "transfer" || articleId ? [story] : [],
    nextCursor: null,
  }));
  const params = { language: "en", mode: "transfer" };
  await act(async () => root.render(await NewsPage({ searchParams: Promise.resolve(params) })));
  expect(button("Transfers").getAttribute("aria-checked")).toBe("true");
  expect(document.body.textContent).toContain(story.headline);
  await act(async () =>
    root.render(
      await NewsPage({ searchParams: Promise.resolve({ ...params, articleId: story.id }) }),
    ),
  );
  expect(link("All news").getAttribute("href")).toBe("/news?language=en&mode=transfer");
  expect(link("example.com").href).toBe(story.primaryUrl);
  expect(link("ไทย")).toBeUndefined();
  expect(document.body.textContent).toContain(story.summaryBullets[0]);
});

it("looks up an article by ID alone and uses its published language for the return route", async () => {
  api.read.mockImplementation(async ({ language }) => ({ data: language ? [] : [story] }));
  await act(async () =>
    root.render(
      await NewsPage({
        searchParams: Promise.resolve({ articleId: story.id, language: "th", tab: "trending" }),
      }),
    ),
  );
  expect(api.read).toHaveBeenCalledExactlyOnceWith({ articleId: story.id, limit: 1 });
  expect(document.body.textContent).toContain(story.headline);
  expect(link("All news").getAttribute("href")).toBe("/news?language=en&mode=trending");
});

it.each([
  [{ tab: "latest", category: "transfer" }, "Transfers", "transfer"],
  [{ tab: "trending", category: "transfer" }, "Trending", "trending"],
  [{ tab: "latest", category: "all" }, "Latest", "latest"],
  [{ mode: "injury", tab: "trending" }, "Injuries", "injury"],
  [{ tab: "personalized" }, "For You", "personalized"],
] as const)(
  "accepts mobile feed filters %j and preserves the origin in story links",
  async (filter, label, mode) => {
    api.read.mockResolvedValue({ data: [story], nextCursor: null });
    api.trending.mockResolvedValue({ data: [story], nextCursor: null });
    await act(async () =>
      root.render(
        await NewsPage({
          searchParams: Promise.resolve({ language: "en", ...filter }),
        }),
      ),
    );
    expect(button(label).getAttribute("aria-checked")).toBe("true");
    const url = new URL(link(story.headline).href);
    expect(url.searchParams.get("mode")).toBe(mode);
    expect(url.searchParams.get("language")).toBe("en");
    expect(url.searchParams.get("articleId")).toBe(story.id);
  },
);

it("dates stale trending stories independently of Latest and retries an unavailable trending feed", async () => {
  api.trending
    .mockResolvedValueOnce({ data: [story], feedStatus: "stale" })
    .mockResolvedValueOnce({ data: [], feedStatus: "unavailable" })
    .mockResolvedValueOnce({ data: [story], feedStatus: "current" });
  await act(async () =>
    root.render(
      await NewsPage({ searchParams: Promise.resolve({ language: "en", mode: "trending" }) }),
    ),
  );
  expect(document.body.textContent).toContain("News updates are delayed");
  expect(document.body.textContent).not.toContain("● Breaking");
  await act(async () => button("Refresh").click());
  expect(document.body.textContent).toContain("temporarily unavailable");
  await act(async () => button("Retry").click());
  expect(document.body.textContent).toContain("● Breaking");
  expect(api.trending).toHaveBeenCalledTimes(3);
});

it("shares one deadline across sidebar fixtures and analysis and keeps the news readable", async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  try {
    api.read.mockResolvedValueOnce({ data: [story], nextCursor: null });
    api.fixtures.mockResolvedValueOnce({ data: [{ id: 42, isLive: true, participants: [] }] });
    api.analysis.mockImplementationOnce(async (_id, _params, options) => {
      deadline.abort();
      options?.signal.throwIfAborted();
      return { analysis: null };
    });
    const result = await getNewsPageData("en");
    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(api.fixtures.mock.calls.map((call) => call[1]?.signal)).toEqual([
      deadline.signal,
      deadline.signal,
    ]);
    expect(api.analysis).toHaveBeenCalledWith(42, { language: "en" }, { signal: deadline.signal });
    expect(result.aiContext?.keyFactor).toBeNull();
    expect(result.latest).toEqual([story]);
  } finally {
    timeout.mockRestore();
  }
});

it("cancels stalled recommendations and displays public news with a retry", async () => {
  api.user = "alice";
  api.personal.mockReturnValueOnce(new Promise(() => {}));
  vi.useFakeTimers();
  try {
    await act(async () =>
      root.render(<NewsFeed language="en" initialLatest={[story]} feedStatus="current" />),
    );
    expect(document.body.textContent).toContain("Loading your news");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_001);
    });
    expect(api.personal.mock.calls[0]?.[1]?.signal.aborted).toBe(true);
    expect(
      document.querySelector('[role="status"]')?.classList.contains("text-muted-foreground"),
    ).toBe(true);
    expect(document.body.textContent).toContain("Showing public news");
    expect(document.body.textContent).toContain(story.headline);
    expect(button("Retry")).toBeDefined();
  } finally {
    vi.useRealTimers();
  }
});

it("shows a lead recommendation reason, isolates users, and labels the public fallback while retrying", async () => {
  api.user = "alice";
  let resolveBob!: (value: unknown) => void;
  api.personal
    .mockResolvedValueOnce({
      data: [{ article: story, reasons: ["favorite_team"] }],
      feedStatus: "stale",
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBob = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: [] });
  const render = () =>
    act(async () =>
      root.render(
        <NewsFeed
          language="en"
          initialLatest={[{ ...story, headline: "Public story" }]}
          feedStatus="current"
        />,
      ),
    );
  await render();
  expect(
    [...document.querySelectorAll("p")]
      .find((p) => p.textContent === "Favorite team")
      ?.classList.contains("text-primary"),
  ).toBe(true);
  expect(document.body.textContent).toContain("News updates are delayed");
  api.user = "bob";
  await render();
  expect(document.body.textContent).toContain("Loading your news");
  expect(document.body.textContent).not.toContain(story.headline);
  api.user = "carol";
  await render();
  await act(async () => resolveBob({ data: [{ article: story, reasons: ["trending"] }] }));
  expect(document.body.textContent).not.toContain(story.headline);
  expect(document.body.textContent).toContain("Could not load your news");
  await act(async () => button("Retry").click());
  expect(document.body.textContent).toContain("No personalized stories");
  expect(document.body.textContent).toContain("Public story");
});

it("does not label old public articles as breaking when recommendations are empty", async () => {
  api.user = "alice";
  api.personal.mockResolvedValueOnce({ data: [], feedStatus: "current" });
  await act(async () =>
    root.render(<NewsFeed language="en" feedStatus="stale" initialLatest={[story]} />),
  );
  expect(document.body.textContent).toContain("News updates are delayed");
  expect(document.body.textContent).not.toContain("● Breaking");
});

it.each([null, "bob"])(
  "does not reuse a private page on returning to the same account after %s",
  async (intermediate) => {
    api.user = "alice";
    api.personal
      .mockResolvedValueOnce({ data: [{ article: story, reasons: ["favorite_player"] }] })
      .mockImplementation(() => new Promise(() => {}));
    const render = () => act(async () => root.render(<NewsFeed language="en" />));
    await render();
    expect(document.body.textContent).toContain("Favorite player");
    api.user = intermediate;
    await render();
    api.user = "alice";
    await render();
    expect(document.body.textContent).toContain("Loading your news");
    expect(document.body.textContent).not.toContain(story.headline);
    expect(document.body.textContent).not.toContain("Favorite player");
  },
);

it.each(["11111111-1111-1111-1111-111111111111", "11111111-1111-9111-8111-111111111111"])(
  "rejects a malformed story ID locally without a retry loop for %s",
  async (articleId) => {
    api.read.mockRejectedValue(new Error("Bad request"));
    await act(async () =>
      root.render(
        await NewsPage({
          searchParams: Promise.resolve({ language: "en", articleId }),
        }),
      ),
    );
    expect(api.read).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("no longer available");
    expect(button("Retry")).toBeUndefined();
    expect(link("All news").getAttribute("href")).toBe("/news?language=en");
  },
);

it("preserves an English pinned analysis through translation and a Thai match briefing", async () => {
  const thai = { ...story, language: "th" as const };
  const id = "0198b135-d9d0-7000-8000-000000000042";
  api.read.mockResolvedValueOnce({ data: [thai], translationId: id });
  await act(async () =>
    root.render(
      await NewsPage({
        searchParams: Promise.resolve({
          articleId: thai.id,
          fixtureId: "42",
          matchTab: "ai",
          matchLanguage: "en",
          analysisId: id,
        }),
      }),
    ),
  );
  expect(link("ข่าวที่เกี่ยวข้อง").getAttribute("href")).toBe(
    "/match/42?tab=ai&language=en&analysisId=" + id + "&newsLanguage=th#related-news",
  );
  const translated = new URL(link("English").href);
  expect(translated.searchParams.get("matchTab")).toBe("ai");
  expect(translated.searchParams.get("matchLanguage")).toBe("en");
  expect(translated.searchParams.get("analysisId")).toBe(id);
});

it("keeps the original match and language on an article error, retry and return", async () => {
  api.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ data: [story] });
  const params = { language: "en", fixtureId: "42", articleId: story.id };
  const render = () =>
    act(async () => root.render(await NewsPage({ searchParams: Promise.resolve(params) })));
  await render();
  expect(document.body.textContent).toContain("Could not load this story");
  await act(async () => button("Retry").click());
  expect(api.refresh).toHaveBeenCalledOnce();
  await render();
  expect(link("Related news").getAttribute("href")).toBe("/match/42?newsLanguage=en#related-news");
  expect(api.read).toHaveBeenLastCalledWith({ articleId: story.id, limit: 1 });
  expect(document.body.textContent).toContain(story.summaryBullets[0]);
});

it.each(["en", "th"] as const)(
  "opens the AI tab in the news language and uses the latest team observation (%s)",
  async (language) => {
    api.fixtures.mockResolvedValueOnce({
      data: [
        {
          id: 42,
          isLive: true,
          participants: [{ team: { name: "City", id: 13 }, location: "away" }],
        },
      ],
    });
    api.analysis.mockResolvedValueOnce({
      fixtureId: 42,
      analysis: {
        fixtureId: 42,
        language,
        generatedAt: "2027-01-01T00:12:00Z",
        explanation: { decidingFactors: ["Match context"] },
        momentum: [
          { minute: 59, intensity: 87, teamId: 13, explanation: "Latest pressure" },
          { minute: 30, intensity: 28, teamId: 13, explanation: "Earlier pressure" },
        ],
      },
    });
    const page = await NewsPage({ searchParams: Promise.resolve({ language, mode: "latest" }) });
    await act(async () => root.render(page));
    expect(
      link(language === "en" ? "Open match analysis" : "เปิด Match Analysis").getAttribute("href"),
    ).toBe("/match/42?tab=ai&language=" + language);
    expect(document.body.textContent).toContain("Latest pressure");
    expect(document.body.textContent).toContain("87/100");
    expect(document.body.textContent).not.toContain("Earlier pressure");
    expect(document.querySelector('time[datetime="2027-01-01T00:12:00Z"]')).not.toBeNull();
  },
);
it.each([
  [42, "th"],
  [43, "en"],
] as const)(
  "never attaches an unrelated AI result (%s %s) to the News match",
  async (fixtureId, language) => {
    api.fixtures.mockResolvedValueOnce({ data: [{ id: 42, isLive: true, participants: [] }] });
    api.analysis.mockResolvedValueOnce({
      fixtureId: 42,
      analysis: {
        fixtureId,
        language,
        explanation: { decidingFactors: ["Wrong match or language"] },
        momentum: [],
      },
    });
    const page = await getNewsPageData("en");
    expect(page.aiContext?.keyFactor).toBeNull();
  },
);

it("pins the For You feed and only counts an article after it opens, including direct links", async () => {
  api.user = "alice";
  await act(async () => root.render(<NewsFeed language="en" initialLatest={[story]} />));
  expect(api.personal).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ headers: { authorization: "Bearer session-alice" } }),
  );
  expect(api.engage).not.toHaveBeenCalled();
  const open = () =>
    act(async () =>
      root.render(await NewsPage({ searchParams: Promise.resolve({ articleId: story.id }) })),
    );
  api.read.mockRejectedValueOnce(new Error("offline"));
  await open();
  expect(api.engage).not.toHaveBeenCalled();
  api.read.mockResolvedValue({ data: [story] });
  await open();
  await open();
  expect(api.engage).toHaveBeenCalledTimes(1);
  expect(api.engage).toHaveBeenCalledWith(
    story.id,
    expect.objectContaining({ headers: { authorization: "Bearer session-alice" } }),
  );
  api.user = "bob";
  await open();
  expect(api.engage).toHaveBeenCalledTimes(1);
});
it("keeps public stories readable without fetching or recording news as another account", async () => {
  api.user = "alice";
  api.getSession.mockResolvedValue({
    data: { session: { user: { id: "bob" }, access_token: "other" } },
  });
  await act(async () => root.render(<NewsFeed language="en" initialLatest={[story]} />));
  expect(api.personal).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(story.headline);
  expect(link("Sign in").getAttribute("href")).toContain("/login?next=");
  api.read.mockResolvedValueOnce({ data: [story] });
  await act(async () =>
    root.render(await NewsPage({ searchParams: Promise.resolve({ articleId: story.id }) })),
  );
  expect(api.engage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(story.headline);
});

it.each([401, 403])(
  "shows sign-in and public stories on %i instead of asking to retry private reads",
  async (status) => {
    api.user = "alice";
    api.personal.mockRejectedValueOnce(new ApiRequestError("denied", status));
    await act(async () => root.render(<NewsFeed language="en" initialLatest={[story]} />));
    expect(document.body.textContent).toContain(story.headline);
    expect(link("Sign in").getAttribute("href")).toContain("/login?next=");
    expect(document.body.textContent).not.toContain("Could not load your news");
  },
);
