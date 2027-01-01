import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import { ApiRequestError } from "@goal-app/api-client";
import type { NewsArticle } from "@goal-app/contracts";

import { goalApi } from "@/lib/api";
import { RelatedNews } from "@/components/match/related-news";
import NewsScreen from "../app/news";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listMyFootballNews: jest.fn(),
    recordNewsEngagement: jest.fn(async () => ({ recorded: true })),
    listMatchRelatedNews: jest.fn(),
    listTrendingFootballNews: jest.fn(async () => ({
      data: [
        {
          id: "story",
          category: "breaking",
          headline: "Earlier report",
          discoveredAt: "2026-12-01T00:00:00Z",
          summary: "Saved",
          summaryBullets: [],
          sources: [],
        },
      ],
      nextCursor: null,
      feedStatus: "stale",
    })),
    listFootballNews: jest.fn(async ({ articleId }: { articleId?: string }) => ({
      data: [],
      nextCursor: null,
      feedStatus: articleId ? undefined : "unavailable",
    })),
  },
}));
let mockMember: string | null = null;
const mockGetSession = jest.fn(async () => ({
  data: { session: mockMember ? { user: { id: mockMember }, access_token: "first" } : null },
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }),
}));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: mockMember ? { user: { id: mockMember } } : null, loading: false }),
}));

function NewsRoute() {
  const { tab, articleId } = useLocalSearchParams();
  return (
    <>
      <Text>
        {String(tab ?? "latest")} / {String(articleId ?? "feed")}
      </Text>
      <NewsScreen />
    </>
  );
}
function HomeRoute() {
  const { language } = useLocalSearchParams();
  return <Text>{String(language)}</Text>;
}
const enArticle: NewsArticle = {
  category: "breaking",
  confidence: 0.9,
  discoveredAt: "2026-12-01T00:00:00Z",
  entities: [],
  headline: "English report",
  id: "c7776560-bdac-4eb8-bf7e-f4dbde209ba2",
  importance: 90,
  isBreaking: true,
  language: "en",
  primaryUrl: "https://reuters.com/sports/story",
  sources: [
    { domain: "reuters.com", title: "Football update", url: "https://reuters.com/sports/story" },
  ],
  summary: "Report summary",
  summaryBullets: ["Verified detail"],
  topicKey: "global:breaking",
  updatedAt: "2026-12-01T00:00:00Z",
};

describe("NewsScreen", () => {
  beforeEach(() => {
    mockMember = null;
    jest.clearAllMocks();
  });
  it("falls back to public news when the stored session no longer matches the rendered account", async () => {
    mockMember = "member";
    mockGetSession.mockResolvedValueOnce({
      data: { session: { user: { id: "another" }, access_token: "second" } },
    });
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      { news: NewsRoute },
      { initialUrl: "/news?tab=personalized&language=en" },
    );
    expect(goalApi.listMyFootballNews).not.toHaveBeenCalled();
    expect(screen.getByText(enArticle.headline)).toBeTruthy();
    expect(screen.getByText("Sign in")).toBeTruthy();
    expect(goalApi.recordNewsEngagement).not.toHaveBeenCalled();
  });
  it("skips a missing story and records a successful deep link once under the active member", async () => {
    mockMember = "member";
    const first = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?articleId=" + enArticle.id },
    );
    expect(goalApi.recordNewsEngagement).not.toHaveBeenCalled();
    await first.unmount();
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?articleId=" + enArticle.id },
    );
    expect(screen.getByText(enArticle.headline)).toBeTruthy();
    expect(goalApi.recordNewsEngagement).toHaveBeenCalledTimes(1);
    expect(goalApi.recordNewsEngagement).toHaveBeenCalledWith(
      enArticle.id,
      expect.objectContaining({ headers: { authorization: "Bearer first" } }),
    );
  });
  it.each([401, 403])(
    "offers sign-in while showing public stories after a %i response",
    async (status) => {
      mockMember = "member";
      jest
        .mocked(goalApi.listMyFootballNews)
        .mockRejectedValueOnce(new ApiRequestError("denied", status));
      jest
        .mocked(goalApi.listFootballNews)
        .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
      const screen = await renderRouter(
        { news: NewsRoute },
        { initialUrl: "/news?tab=personalized&language=en" },
      );
      expect(screen.getByText(enArticle.headline)).toBeTruthy();
      expect(screen.getByText("Sign in")).toBeTruthy();
      expect(screen.queryByText("Retry recommendations")).toBeNull();
    },
  );
  it("shows public news alongside the guest prompt without requesting recommendations", async () => {
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      { news: NewsRoute },
      { initialUrl: "/news?tab=personalized&language=en" },
    );
    expect(screen.getByText("Sign in")).toBeTruthy();
    expect(screen.getByText(enArticle.headline)).toBeTruthy();
    expect(goalApi.listMyFootballNews).not.toHaveBeenCalled();
  });
  it("pages through public stories without asking for empty recommendations again", async () => {
    mockMember = "member";
    jest.mocked(goalApi.listMyFootballNews).mockResolvedValueOnce({
      data: [],
      generatedAt: enArticle.discoveredAt,
      feedStatus: "current",
    });
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: "more", feedStatus: "stale" })
      .mockResolvedValueOnce({
        data: [{ ...enArticle, id: "other", headline: "Second report" }],
        nextCursor: null,
      });
    const screen = await renderRouter(
      { news: NewsRoute },
      { initialUrl: "/news?tab=personalized&language=en" },
    );
    expect(screen.getByText(/No personalized stories yet/).props.className).toContain("text-muted");
    expect(screen.getByText(/Latest news is out of date/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Load more"));
    expect(screen.getByText(enArticle.headline)).toBeTruthy();
    expect(screen.getByText("Second report")).toBeTruthy();
    expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "more", language: "en" }),
    );
    expect(goalApi.listMyFootballNews).toHaveBeenCalledTimes(1);
  });
  it("recovers from stalled recommendations and replaces the public feed on retry", async () => {
    mockMember = "member";
    jest
      .mocked(goalApi.listMyFootballNews)
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({
        data: [
          { article: { ...enArticle, headline: "Favorite story" }, reasons: ["favorite_team"] },
        ],
        generatedAt: enArticle.discoveredAt,
      });
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: "more" });
    const screen = await renderRouter(
      { news: NewsRoute },
      { initialUrl: "/news?tab=personalized&language=en" },
    );
    await act(async () => jest.advanceTimersByTimeAsync(20_001));
    expect(jest.mocked(goalApi.listMyFootballNews).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(screen.getByText(/Showing public news/)).toBeTruthy();
    expect(screen.getByText(enArticle.headline)).toBeTruthy();
    await fireEvent.press(screen.getByText("Retry recommendations"));
    expect(screen.getByText("Favorite story")).toBeTruthy();
    expect(screen.getByText("Favorite team").props.className).toContain("text-primary");
    expect(screen.getByText("BREAKING").props.className).toContain("text-primary");
    expect(screen.getByText("Favorite story").props.className).toContain("font-headline ");
    expect(screen.getByText(/Verified detail/).props.className).toContain("text-muted");
    expect(screen.queryByText("Load more")).toBeNull();
    expect(screen.queryByText(enArticle.headline)).toBeNull();
  });
  it.each(["team", "league", "player"] as const)(
    "opens the %s in the headline in the story language",
    async (entityType) => {
      jest.mocked(goalApi.listFootballNews).mockResolvedValueOnce({
        data: [
          {
            ...enArticle,
            entities: [{ entityType: "league", entityId: 2257, relevance: 1 }],
            headlineProfiles: [{ entityType, entityId: 8, name: "Example United" }],
          },
        ],
        nextCursor: null,
      });
      function Destination() {
        const params = useLocalSearchParams();
        return <Text>{String(params[entityType + "Id"]) + " / " + String(params.language)}</Text>;
      }
      const screen = await renderRouter(
        { news: NewsRoute, [entityType + "/[" + entityType + "Id]"]: Destination },
        { initialUrl: "/news?articleId=" + enArticle.id },
      );
      await fireEvent.press(screen.getByText("Example United"));
      expect(screen.getByText("8 / en")).toBeTruthy();
    },
  );
  it("labels a changing source page without promising a permanent story link", async () => {
    const primaryUrl = "https://www.skysports.com/football/live-blog/123/ticker";
    jest.mocked(goalApi.listFootballNews).mockResolvedValueOnce({
      data: [
        {
          ...enArticle,
          primaryUrl,
          sources: [{ domain: "skysports.com", url: primaryUrl, title: "Updates" }],
        },
      ],
      nextCursor: null,
    });
    const screen = await renderRouter(
      { news: NewsRoute },
      { initialUrl: "/news?articleId=" + enArticle.id },
    );
    expect(screen.getByText(/Open rolling coverage/)).toBeTruthy();
    expect(screen.queryByText(/Read original story/)).toBeNull();
  });
  it("accepts web category links, opens an article, and returns to the original language and category", async () => {
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null })
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      {
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
        news: NewsRoute,
      },
      { initialUrl: "/news?mode=transfer&language=en" },
    );
    expect(goalApi.listFootballNews).toHaveBeenCalledWith(
      expect.objectContaining({ category: "transfer", language: "en" }),
    );
    await fireEvent.press(screen.getByText(enArticle.headline));
    expect(goalApi.listFootballNews).toHaveBeenLastCalledWith({
      articleId: enArticle.id,
      limit: 1,
    });
    await fireEvent.press(screen.getByText(/All news/));
    expect(screen.getByText("latest / feed")).toBeTruthy();
    expect(screen.getByText(enArticle.headline)).toBeTruthy();
    await fireEvent.press(screen.getByText("Injuries"));
    expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "injury", language: "en" }),
    );
  });
  it("reads article links without filtering on stale language, then returns to web Trending", async () => {
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      { news: NewsScreen },
      {
        initialUrl: "/news?mode=trending&language=th&articleId=" + enArticle.id,
      },
    );
    expect(goalApi.listFootballNews).toHaveBeenCalledWith({ articleId: enArticle.id, limit: 1 });
    expect(goalApi.listTrendingFootballNews).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(/All news/));
    expect(goalApi.listTrendingFootballNews).toHaveBeenCalledWith({ language: "en", limit: 10 });
    await fireEvent.press(screen.getByRole("tab", { name: "Latest" }));
    expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: "en", limit: 20 }),
    );
  });
  it("preserves a mobile category link when leaving a story, then passes the language home", async () => {
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      { news: NewsScreen, index: HomeRoute },
      {
        initialUrl: "/news?tab=latest&category=breaking&articleId=" + enArticle.id,
      },
    );
    await fireEvent.press(screen.getByText(/All news/));
    expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: "en", category: "breaking" }),
    );
    await fireEvent.press(screen.getByLabelText("GOAL"));
    expect(screen.getByText("en")).toBeTruthy();
  });
  it("opens a public story from For You without requesting personalized data until return", async () => {
    mockMember = "member";
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    jest.mocked(goalApi.listMyFootballNews).mockResolvedValueOnce({
      data: [{ article: enArticle, reasons: ["favorite_team"] }],
      generatedAt: enArticle.discoveredAt,
    });
    const screen = await renderRouter(
      { news: NewsScreen },
      {
        initialUrl: "/news?mode=personalized&articleId=" + enArticle.id,
      },
    );
    expect(goalApi.listMyFootballNews).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "For you" }).props.accessibilityState.selected).toBe(
      true,
    );
    await fireEvent.press(screen.getByText(/All news/));
    expect(goalApi.listMyFootballNews).toHaveBeenCalledWith(
      { language: "en", limit: 20 },
      expect.objectContaining({
        signal: expect.anything(),
        headers: { authorization: "Bearer first" },
      }),
    );
    expect(screen.getByText("Favorite team")).toBeTruthy();
  });
  it("opens a language-specific trending link, then keeps that language and localizes personalization reasons", async () => {
    mockMember = "member";
    jest
      .mocked(goalApi.listTrendingFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], feedStatus: "stale", nextCursor: null });
    jest.mocked(goalApi.listMyFootballNews).mockResolvedValueOnce({
      data: [{ article: enArticle, reasons: ["favorite_team"] }],
      generatedAt: enArticle.discoveredAt,
      feedStatus: "stale",
    });
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?tab=trending&language=en" },
    );
    expect(goalApi.listTrendingFootballNews).toHaveBeenCalledWith({ language: "en", limit: 10 });
    expect(screen.getByText(/Trending news is out of date/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "For you" }));
    expect(goalApi.listMyFootballNews).toHaveBeenCalledWith(
      { language: "en", limit: 20 },
      expect.objectContaining({
        signal: expect.anything(),
        headers: { authorization: "Bearer first" },
      }),
    );
    expect(screen.getByText("Favorite team")).toBeTruthy();
    expect(screen.queryByText("favorite_team")).toBeNull();
    expect(screen.queryByText(/Trending news is out of date/)).toBeNull();
    expect(screen.getByText(/Personalized news is out of date/)).toBeTruthy();
    expect(screen.getByText("• Verified detail")).toBeTruthy();
  });
  it("switches an article in place and keeps the feed category in the selected language", async () => {
    const thai = {
      ...enArticle,
      id: "0198b135-d9d0-7000-8000-000000000002",
      language: "th" as const,
      headline: "ข่าวด่วนวันนี้",
    };
    const englishPage = { data: [enArticle], nextCursor: null, translationId: thai.id };
    const thaiPage = { data: [thai], nextCursor: null, translationId: enArticle.id };
    const news = jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce(englishPage)
      .mockResolvedValueOnce(thaiPage);
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?mode=breaking&language=en&articleId=" + enArticle.id },
    );
    await fireEvent.press(screen.getByText("ไทย"));
    expect(news).toHaveBeenLastCalledWith({ articleId: thai.id, limit: 1 });
    expect(screen.getByText(thai.headline)).toBeTruthy();
    await fireEvent.press(screen.getByText(/ดูข่าวทั้งหมด/));
    expect(news).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "breaking", language: "th" }),
    );
  });

  it("opens a related story and returns to the same match screen", async () => {
    jest
      .mocked(goalApi.listMatchRelatedNews)
      .mockResolvedValueOnce({ fixtureId: 44, data: [enArticle] });
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      {
        "match/[fixtureId]": () => <RelatedNews fixtureId={44} />,
        news: NewsScreen,
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
      },
      { initialUrl: "/match/44" },
    );
    await fireEvent.press(screen.getByText(enArticle.headline));
    expect(screen.getByText(/← Related news/)).toBeTruthy();
    expect(screen.queryByText("ไทย")).toBeNull();
    await fireEvent.press(screen.getByText(/← Related news/));
    expect(screen.getByText("MATCH BRIEFING")).toBeTruthy();
  });
  it("keeps the match and language when an external related-story link has no prior screen", async () => {
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    function MatchTarget() {
      const { fixtureId, tab, newsLanguage } = useLocalSearchParams();
      return <Text>{[fixtureId, tab, newsLanguage].join("/")}</Text>;
    }
    const screen = await renderRouter(
      { news: NewsScreen, "match/[fixtureId]": MatchTarget },
      { initialUrl: "/news?fixtureId=44&articleId=" + enArticle.id },
    );
    await fireEvent.press(screen.getByText(/← Related news/));
    expect(screen.getByText("44/news/en")).toBeTruthy();
  });

  it.each([
    ["ai", "th", enArticle.id, "ai/th/en/" + enArticle.id],
    ["stats", "en", enArticle.id, "stats/en/en/"],
    ["ai", "en", "not-an-id", "ai/en/en/"],
    ["//example.org", "bad", enArticle.id, "news//en/"],
  ])(
    "restores only a valid match view from an external story with tab %s",
    async (tab, lang, id, expected) => {
      jest
        .mocked(goalApi.listFootballNews)
        .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
      function MatchTarget() {
        const p = useLocalSearchParams();
        return <Text>{[p.tab, p.language, p.newsLanguage, p.analysisId].join("/")}</Text>;
      }
      const screen = await renderRouter(
        { news: NewsScreen, "match/[fixtureId]": MatchTarget },
        {
          initialUrl:
            "/news?fixtureId=44&articleId=" +
            enArticle.id +
            "&matchTab=" +
            encodeURIComponent(tab) +
            "&matchLanguage=" +
            lang +
            "&analysisId=" +
            id,
        },
      );
      await fireEvent.press(screen.getByText(/← Related news/));
      expect(screen.getByText(expected)).toBeTruthy();
    },
  );
  it("returns from an English article notification to the corresponding language feed", async () => {
    jest
      .mocked(goalApi.listFootballNews)
      .mockResolvedValueOnce({ data: [enArticle], nextCursor: null });
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?articleId=" + enArticle.id },
    );
    expect(goalApi.listFootballNews).toHaveBeenCalledWith({ articleId: enArticle.id, limit: 1 });
    await fireEvent.press(screen.getByText(/All news/));
    expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: "en" }),
    );
  });
  it("switches related match summaries to English, with language-specific retries", async () => {
    jest
      .mocked(goalApi.listMatchRelatedNews)
      .mockResolvedValueOnce({ data: [], fixtureId: 44 })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: [enArticle], fixtureId: 44, feedStatus: "stale" });
    const screen = await renderRouter({ index: () => <RelatedNews fixtureId={44} /> });
    expect(screen.getByText("ยังไม่มีข่าวที่เชื่อมกับแมตช์นี้")).toBeTruthy();
    await fireEvent.press(screen.getByText("English"));
    expect(goalApi.listMatchRelatedNews).toHaveBeenLastCalledWith(44, { language: "en", limit: 4 });
    await fireEvent.press(screen.getByText(/Retry/));
    expect(screen.getByText("English report")).toBeTruthy();
    expect(screen.getByText(/Related news is out of date/)).toBeTruthy();
    expect(screen.getByText("• Verified detail")).toBeTruthy();
    expect(screen.getByText("reuters.com ↗")).toBeTruthy();
  });
  it("distinguishes an unavailable related news feed from an empty match", async () => {
    jest
      .mocked(goalApi.listMatchRelatedNews)
      .mockResolvedValueOnce({ data: [], fixtureId: 44, feedStatus: "unavailable" });
    const screen = await renderRouter({ index: () => <RelatedNews fixtureId={44} /> });
    expect(screen.getByText(/ข่าวที่เกี่ยวข้องไม่พร้อมให้บริการ/)).toBeTruthy();
    expect(screen.queryByText("ยังไม่มีข่าวที่เชื่อมกับแมตช์นี้")).toBeNull();
  });
  it("clears the article deep link and keeps the active tab in the route", async () => {
    const screen = await renderRouter(
      { news: NewsRoute },
      { initialUrl: "/news?articleId=c7776560-bdac-4eb8-bf7e-f4dbde209ba2" },
    );
    await fireEvent.press(await screen.findByText("มาแรง"));
    expect(await screen.findByText("trending / feed")).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "สำหรับคุณ" }));
    expect(await screen.findByText("personalized / feed")).toBeTruthy();
  });
  it("does not send malformed notification identifiers to the API", async () => {
    jest.mocked(goalApi.listFootballNews).mockClear();
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?articleId=bad-id" },
    );
    expect(await screen.findByText("ไม่พบข่าวนี้")).toBeTruthy();
    expect(goalApi.listFootballNews).not.toHaveBeenCalled();
  });
  it("keeps saved articles visible and labels stale trending news when opened from Home", async () => {
    const screen = await renderRouter({ news: NewsScreen }, { initialUrl: "/news?tab=trending" });
    await waitFor(() => expect(screen.getByText("Earlier report")).toBeTruthy());
    expect(screen.getByText(/ข่าวมาแรงยังไม่อัปเดต/)).toBeTruthy();
  });

  it("opens a notification by article ID without forcing Thai and can return to the language feed", async () => {
    const id = "c7776560-bdac-4eb8-bf7e-f4dbde209ba2";
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?articleId=" + id },
    );
    await waitFor(() =>
      expect(goalApi.listFootballNews).toHaveBeenCalledWith({ articleId: id, limit: 1 }),
    );
    expect(screen.getByText("ไม่พบข่าวนี้")).toBeTruthy();
    await fireEvent.press(screen.getByText("← ดูข่าวทั้งหมด"));
    await waitFor(() =>
      expect(screen.getByText("ข่าวล่าสุดไม่พร้อมให้บริการชั่วคราว")).toBeTruthy(),
    );
    expect(screen.queryByText("ยังไม่มีข่าวในหมวดนี้")).toBeNull();
    await fireEvent.press(screen.getByText("English"));
    await waitFor(() =>
      expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
        expect.objectContaining({ language: "en" }),
      ),
    );
  });
});
