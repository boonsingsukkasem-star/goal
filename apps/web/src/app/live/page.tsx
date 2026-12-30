import type { Metadata } from "next";
import { connection } from "next/server";

import { getDateKey } from "@goal-app/config";
import { goalApi } from "@/lib/api";
import { HomeFixtureBoard } from "../home-fixture-board";
import { homeFixtureQuery } from "../home-fixture-model";

export const metadata: Metadata = {
  description: "ผลฟุตบอลสด โปรแกรมวันนี้ และผลการแข่งขันแยกตามลีก",
  title: "Live Scores",
};

export default async function LivePage() {
  await connection();
  const now = new Date();
  const todayKey = getDateKey(now);
  const initial = await goalApi()
    .listFootballFixtures(homeFixtureQuery(todayKey, "live", now))
    .catch(() => null);
  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl space-y-6 px-4 py-8 md:px-8 md:py-12">
      <h1 className="font-headline text-4xl uppercase sm:text-6xl">ผลบอลสดและผลย้อนหลัง</h1>
      <HomeFixtureBoard
        initial={initial ?? { data: [], nextCursor: null }}
        initialError={!initial}
        initialFilter="live"
        todayKey={todayKey}
      />
    </main>
  );
}
