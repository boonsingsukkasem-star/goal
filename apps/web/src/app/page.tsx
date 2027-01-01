import { connection } from "next/server";

import { getHomeScoreData } from "./home-data";
import { HomeScoreboard } from "./home-scoreboard";

export default async function HomePage() {
  await connection();
  const data = await getHomeScoreData();

  return (
    <HomeScoreboard
      aiInsights={data.aiInsights}
      initialAsOf={data.asOf}
      initialExtraKickoff={data.extraKickoff}
      initialError={data.fixturesError}
      initialFixtures={data.fixtures}
      initialFeed={data.feed}
      initialLiveFeed={data.liveFeed}
      initialNextCursor={data.nextCursor}
      initialLiveFixtures={data.liveFixtures}
      initialLiveError={data.liveError}
      news={data.news}
      newsMode={data.newsMode}
      newsStatus={data.newsStatus}
      todayKey={data.todayKey}
    />
  );
}
