import type { NewsArticlePageDataItem } from "@goal-app/api-client";

import { getFixtureTeams } from "@/components/score/score-components";
import { goalApi } from "@/lib/api";

export type NewsAiContext = {
  awayName: string;
  fixtureId: number;
  homeName: string;
  intensity: number | null;
  isLive: boolean;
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
  latest: NewsArticlePageDataItem[];
  nextCursor: string | null;
  trending: NewsArticlePageDataItem[];
};

export async function getNewsPageData(language: "th" | "en" = "th"): Promise<NewsPageData> {
  const api = goalApi();
  const [latestResult, trendingResult, liveResult, upcomingResult] = await Promise.allSettled([
    api.listFootballNews({ language, limit: 20 }),
    api.listTrendingFootballNews({ language, limit: 20 }),
    api.listFootballFixtures({ limit: 1, liveOnly: true, order: "desc" }),
    api.listFootballFixtures({ limit: 1, status: "upcoming", from: new Date().toISOString() }),
  ]);

  const fixture =
    (liveResult.status === "fulfilled" ? liveResult.value.data[0] : null) ??
    (upcomingResult.status === "fulfilled" ? upcomingResult.value.data[0] : null);
  let aiContext: NewsAiContext | null = null;

  if (fixture) {
    const { away, home } = getFixtureTeams(fixture);
    const analysisResult = await api.getAiMatchAnalysis(fixture.id, { language }).catch(() => null);
    const analysis = analysisResult?.analysis ?? null;
    const momentum = analysis?.momentum.at(-1) ?? null;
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
      intensity: momentum?.intensity ?? null,
      isLive: fixture.isLive,
      keyFactor: analysis?.explanation.decidingFactors[0] ?? analysis?.summary.short ?? null,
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
    latest: latestResult.status === "fulfilled" ? latestResult.value.data : [],
    nextCursor:
      latestResult.status === "fulfilled" ? (latestResult.value.nextCursor ?? null) : null,
    trending: trendingResult.status === "fulfilled" ? trendingResult.value.data : [],
  };
}
