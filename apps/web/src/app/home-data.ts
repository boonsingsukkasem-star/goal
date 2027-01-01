import type {
  FootballFixturePage,
  FootballFixturePageDataItem,
  NewsArticlePageDataItem,
} from "@goal-app/api-client";
import { activeHomeScores, getDateKey } from "@goal-app/config";

import { homeFixtureQuery, liveHomeQuery } from "./home-fixture-model";

import { goalApi } from "@/lib/api";
import { featuredMatch, findNextKickoff, nextKickoff } from "./home-spotlight";
import { cardInsight } from "@/components/score/card-insight";
import type { MatchCardInsight } from "@/components/score/types";

export type HomeScoreData = {
  asOf: number;
  extraKickoff?: FootballFixturePageDataItem;
  aiInsights: Record<number, MatchCardInsight>;
  fixtures: FootballFixturePageDataItem[];
  fixturesError: boolean;
  feed: FootballFixturePage["feed"];
  liveFeed: FootballFixturePage["feed"];
  nextCursor: string | null;
  liveFixtures: FootballFixturePageDataItem[];
  liveError: boolean;
  news: NewsArticlePageDataItem[];
  newsMode: "trending" | "latest";
  newsStatus?: "current" | "stale" | "unavailable";
  todayKey: string;
};

async function loadHomeNews(api: ReturnType<typeof goalApi>) {
  const query = { language: "th", limit: 4 } as const;
  const trending = await api.listTrendingFootballNews(query).catch(() => null);
  if (
    trending &&
    (trending.data.length ||
      (trending.feedStatus !== "unavailable" && trending.feedStatus !== "stale"))
  ) {
    return { ...trending, mode: "trending" as const };
  }
  const latest = await api.listFootballNews(query);
  return { ...latest, mode: "latest" as const };
}

export async function getHomeScoreData(): Promise<HomeScoreData> {
  const asOf = Date.now();
  const todayKey = getDateKey(new Date(asOf));
  const api = goalApi();
  const [fixturesResult, newsResult, liveResult] = await Promise.allSettled([
    api.listFootballFixtures(homeFixtureQuery(todayKey, "all")),
    loadHomeNews(api),
    api.listFootballFixtures(liveHomeQuery()),
  ]);
  const fixtures = fixturesResult.status === "fulfilled" ? fixturesResult.value.data : [];
  const liveFixtures = activeHomeScores(
    liveResult.status === "fulfilled" ? liveResult.value.data : [],
    fixtures,
    liveResult.status === "fulfilled" ? liveResult.value.feed?.liveUpdatedAt : null,
    fixturesResult.status === "fulfilled" ? fixturesResult.value.feed?.liveUpdatedAt : null,
  );
  const more = fixturesResult.status === "fulfilled" && fixturesResult.value.nextCursor;
  const extraKickoff =
    more && !liveFixtures.some((f) => f.isLive) && !nextKickoff(fixtures, asOf)
      ? await findNextKickoff(todayKey, asOf, (query) =>
          api.listFootballFixtures(query, { signal: AbortSignal.timeout(3500) }),
        ).catch(() => undefined)
      : undefined;
  const featuredFixture = featuredMatch(liveFixtures, fixtures, asOf, extraKickoff);
  const analysisIds = [
    ...liveFixtures.slice(0, 2).map((fixture) => fixture.id),
    ...(featuredFixture ? [featuredFixture.id] : []),
  ].filter((id, index, values) => values.indexOf(id) === index);
  const analysisResults = await Promise.allSettled(
    analysisIds.map((fixtureId) =>
      api.getAiMatchAnalysis(fixtureId, { language: "th" }, { signal: AbortSignal.timeout(4000) }),
    ),
  );
  const aiInsights = Object.fromEntries(
    analysisResults.flatMap((result, index) => {
      const insight =
        result.status === "fulfilled" ? cardInsight(analysisIds[index]!, result.value) : undefined;
      return insight ? [[insight.fixtureId, insight] as const] : [];
    }),
  );

  return {
    aiInsights,
    asOf,
    extraKickoff,
    feed: fixturesResult.status === "fulfilled" ? fixturesResult.value.feed : null,
    liveFeed: liveResult.status === "fulfilled" ? liveResult.value.feed : null,
    fixtures,
    nextCursor: fixturesResult.status === "fulfilled" ? fixturesResult.value.nextCursor : null,
    liveFixtures,
    liveError: liveResult.status === "rejected",
    fixturesError: fixturesResult.status === "rejected",
    news: newsResult.status === "fulfilled" ? newsResult.value.data : [],
    newsMode: newsResult.status === "fulfilled" ? newsResult.value.mode : "latest",
    newsStatus: newsResult.status === "fulfilled" ? newsResult.value.feedStatus : "unavailable",
    todayKey,
  };
}
