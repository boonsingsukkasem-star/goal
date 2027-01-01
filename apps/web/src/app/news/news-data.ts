import type { NewsArticlePage, NewsArticlePageDataItem } from "@goal-app/api-client";
import type { NewsCategory } from "@goal-app/contracts";

import { cardInsight } from "@/components/score/card-insight";
import { getFixtureTeams } from "@/components/score/score-components";
import { goalApi } from "@/lib/api";

export type NewsAiContext = {
  awayName: string;
  fixtureId: number;
  homeName: string;
  intensity: number | null;
  generatedAt: string | null;
  keyFactor: string | null;
  minute: number | null;
  momentumExplanation: string | null;
  momentumTeamName: string | null;
};

export type NewsPageData = {
  aiContext: NewsAiContext | null;
  initialError: boolean;
  feedStatus?: "current" | "stale" | "unavailable";
  trendingError: boolean;
  trendingStatus?: NewsArticlePage["feedStatus"];
  categoryPage?: NewsArticlePage | null;
  latest: NewsArticlePageDataItem[];
  nextCursor: string | null;
  trending: NewsArticlePageDataItem[];
};

export async function getNewsPageData(
  language: "th" | "en" = "th",
  category?: NewsCategory,
): Promise<NewsPageData> {
  const api = goalApi();
  // Optional match context gets one shared budget, including its follow-up analysis.
  const signal = AbortSignal.timeout(5_000);
  const [latestResult, trendingResult, liveResult, upcomingResult, categoryResult] =
    await Promise.allSettled([
      api.listFootballNews({ language, limit: 20 }),
      api.listTrendingFootballNews({ language, limit: 20 }),
      api.listFootballFixtures({ limit: 1, liveOnly: true, order: "desc" }, { signal }),
      api.listFootballFixtures(
        { limit: 1, status: "upcoming", from: new Date().toISOString() },
        { signal },
      ),
      category ? api.listFootballNews({ language, category, limit: 20 }) : undefined,
    ]);

  const fixture =
    (liveResult.status === "fulfilled" ? liveResult.value.data[0] : null) ??
    (upcomingResult.status === "fulfilled" ? upcomingResult.value.data[0] : null);
  let aiContext: NewsAiContext | null = null;

  if (fixture) {
    const { away, home } = getFixtureTeams(fixture);
    const analysisResult = signal.aborted
      ? null
      : await api.getAiMatchAnalysis(fixture.id, { language }, { signal }).catch(() => null);
    const insight = analysisResult ? cardInsight(fixture.id, analysisResult, language) : undefined;
    const momentum = insight?.momentum;
    const momentumTeam = momentum
      ? momentum.teamId === home.id
        ? home
        : momentum.teamId === away.id
          ? away
          : null
      : null;

    aiContext = {
      awayName: away.name,
      fixtureId: fixture.id,
      homeName: home.name,
      intensity: momentumTeam ? (momentum?.intensity ?? null) : null,
      generatedAt: insight?.generatedAt ?? null,
      keyFactor: insight?.keyFactor ?? null,
      minute: momentum?.minute ?? null,
      momentumExplanation: momentum?.explanation ?? null,
      momentumTeamName: momentumTeam?.name ?? null,
    };
  }

  return {
    aiContext,
    initialError: latestResult.status === "rejected",
    feedStatus: latestResult.status === "fulfilled" ? latestResult.value.feedStatus : undefined,
    trendingError: trendingResult.status === "rejected",
    trendingStatus:
      trendingResult.status === "fulfilled" ? trendingResult.value.feedStatus : undefined,
    categoryPage: categoryResult.status === "fulfilled" ? categoryResult.value : null,
    latest: latestResult.status === "fulfilled" ? latestResult.value.data : [],
    nextCursor:
      latestResult.status === "fulfilled" ? (latestResult.value.nextCursor ?? null) : null,
    trending: trendingResult.status === "fulfilled" ? trendingResult.value.data : [],
  };
}
