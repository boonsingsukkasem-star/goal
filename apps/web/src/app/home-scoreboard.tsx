"use client";

import {
  getAiMatchAnalysis,
  listFootballFixtures,
  type FootballFixturePage,
  type FootballFixturePageDataItem,
  type NewsArticlePageDataItem,
} from "@goal-app/api-client";
import { activeHomeScores, getDateKey } from "@goal-app/config";
import { AntennaSignal as Radio } from "iconoir-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { AiMatchSpotlight, FeaturedNews, LiveMatchCard } from "@/components/score/score-components";
import { featuredMatch, findNextKickoff, nextKickoff } from "./home-spotlight";
import { cardInsight } from "@/components/score/card-insight";
import type { MatchCardInsight } from "@/components/score/types";
import { SectionHeading } from "@/components/shared/section-heading";
import { StatePanel } from "@/components/shared/state-panel";
import { Button } from "@/components/ui/button";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import { feedIssueMessage, isLiveScanStale, liveScanLabel } from "@/lib/fixture-status";
import { HomeFixtureBoard, type FixtureBoardActions } from "./home-fixture-board";
import { LatestResultsButton } from "./home-latest-results";
import { liveHomeQuery } from "./home-fixture-model";

type HomeScoreboardProps = {
  initialAsOf?: number;
  initialExtraKickoff?: FootballFixturePageDataItem;
  aiInsights?: Record<number, MatchCardInsight>;
  initialError?: boolean;
  initialFixtures: FootballFixturePageDataItem[];
  initialNextCursor?: string | null;
  initialFeed?: FootballFixturePage["feed"];
  initialLiveFeed?: FootballFixturePage["feed"];
  initialLiveFixtures?: FootballFixturePageDataItem[];
  initialLiveError?: boolean;
  news: NewsArticlePageDataItem[];
  newsMode?: "trending" | "latest";
  newsStatus?: "current" | "stale" | "unavailable";
  todayKey: string;
};

export function HomeScoreboard({
  aiInsights = {},
  initialAsOf,
  initialExtraKickoff,
  initialError = false,
  initialFixtures,
  initialNextCursor = null,
  initialFeed,
  initialLiveFeed,
  initialLiveFixtures,
  initialLiveError = false,
  news,
  newsMode,
  newsStatus,
  todayKey,
}: HomeScoreboardProps) {
  const [now, setNow] = useState(() => initialAsOf ?? Date.now());
  const [calendar, setCalendar] = useState(() => ({
    day: todayKey,
    liveAt: initialFeed?.liveUpdatedAt,
    data: initialFixtures,
    more: Boolean(initialNextCursor),
  }));
  const [extra, setExtra] = useState(initialExtraKickoff);
  const updateCalendar = useCallback((day: string, page: FootballFixturePage) => {
    setCalendar({
      day,
      data: page.data,
      more: Boolean(page.nextCursor),
      liveAt: page.feed?.liveUpdatedAt,
    });
    if (!page.nextCursor) setExtra(undefined);
    setNow(Date.now());
  }, []);
  const day = getDateKey(new Date(now));
  const freshDay = calendar.day === day;
  const daily = freshDay ? calendar.data : [];
  const [liveRows, setLiveRows] = useState(
    initialLiveFixtures ?? initialFixtures.filter((fixture) => fixture.isLive),
  );
  const [error, setError] = useState(initialLiveError);
  const [liveFeed, setLiveFeed] = useState(initialLiveFeed ?? initialFeed);
  const liveFixtures = activeHomeScores(liveRows, daily, liveFeed?.liveUpdatedAt, calendar.liveAt);
  const dailyLimit = liveFeed?.issueCode === "daily_quota";
  const feedIssue = feedIssueMessage(liveFeed?.issueCode);
  const recorded = liveFixtures.some((fixture) => fixture.scoreObservedAt);
  const stale = recorded || isLiveScanStale(liveFeed, now);
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const board = useRef<FixtureBoardActions | null>(null);
  const loadLive = useCallback(async () => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setNow(Date.now());
    try {
      configureGoalBrowserApi({ optionalAuth: true });
      const result = await listFootballFixtures(liveHomeQuery(), {
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      setLiveRows(result.data);
      setLiveFeed(result.feed);
      setError(false);
    } catch {
      if (!request.signal.aborted) setError(true);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "hidden") void loadLive();
    };
    const timer = window.setInterval(refresh, liveFeed?.plan === "free" ? 60_000 : 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      pending.current?.abort();
      pending.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadLive, liveFeed?.plan]);

  const featuredFixture = featuredMatch(liveFixtures, daily, now, freshDay ? extra : undefined);
  const needsKickoff =
    !liveFixtures.some((f) => f.isLive) &&
    (!freshDay || (calendar.more && !nextKickoff(daily, now)));
  const minute = Math.floor(now / 60000);
  const lastLookup = useRef(initialAsOf && needsKickoff ? Math.floor(initialAsOf / 60000) : null);
  useEffect(() => {
    if (!needsKickoff || lastLookup.current === minute) return;
    const request = new AbortController();
    configureGoalBrowserApi({ optionalAuth: true });
    void findNextKickoff(day, Date.now(), (query) =>
      listFootballFixtures(query, { signal: request.signal }),
    )
      .then((row) => {
        if (request.signal.aborted) return;
        lastLookup.current = minute;
        setExtra(row);
        if (!freshDay) setCalendar({ day, data: [], more: true, liveAt: undefined });
      })
      .catch(() => {
        /* Keep the last valid pick until the next check. */
      });
    return () => request.abort();
  }, [needsKickoff, day, minute, freshDay]);

  const featuredId = featuredFixture?.id;
  const [refreshed, setRefreshed] = useState<{ id: number; insight?: MatchCardInsight }>();
  const checked = useRef({ id: featuredId, minute });
  useEffect(() => {
    if (!featuredId || (checked.current.id === featuredId && minute === checked.current.minute))
      return;
    const request = new AbortController();
    configureGoalBrowserApi({ optionalAuth: true });
    void getAiMatchAnalysis(featuredId, { language: "th" }, { signal: request.signal })
      .then((result) => {
        if (request.signal.aborted) return;
        checked.current = { id: featuredId, minute };
        setRefreshed({ id: featuredId, insight: cardInsight(featuredId, result) });
      })
      .catch(() => {
        /* Match scores remain usable while the optional insight is unavailable. */
      });
    return () => request.abort();
  }, [featuredId, minute]);
  const insightFor = (id: number) => (refreshed?.id === id ? refreshed.insight : aiInsights[id]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-10 px-4 py-6 md:px-8 md:py-12">
      <h1 className="sr-only">ฟุตบอลวันนี้</h1>
      <section aria-labelledby="live-now-title" className="flex flex-col gap-4">
        <SectionHeading
          live={!error && !feedIssue && !stale && liveFixtures.length > 0}
          action={
            <Link className="text-sm font-semibold text-primary hover:underline" href="/live">
              ดูผลบอลสดทั้งหมด
            </Link>
          }
        >
          <span id="live-now-title">{recorded ? "สกอร์ที่บันทึกไว้" : "Live Now"}</span>
        </SectionHeading>
        {recorded && (
          <p className="text-sm text-muted-foreground">
            เวลาไทยตามที่บันทึกแต่ละคู่ ผลอาจเปลี่ยนแล้ว
          </p>
        )}
        {liveFeed &&
          ((!feedIssue && (liveFeed.plan === "free" || stale)) ||
            (dailyLimit && liveFeed.liveUpdatedAt)) && (
            <p className="text-sm text-muted-foreground">{liveScanLabel(liveFeed)}</p>
          )}
        {(error || feedIssue) && liveFixtures.length > 0 && (
          <div className="flex items-center justify-between gap-3 text-sm" role="alert">
            <span>{feedIssue ?? "อัปเดต Live ไม่สำเร็จ"} · ข้อมูลอาจไม่ใช่สถานะล่าสุด</span>
            <Button disabled={loading} onClick={() => void loadLive()} size="sm" variant="outline">
              {loading ? "กำลังโหลด…" : "ลองอีกครั้ง"}
            </Button>
          </div>
        )}
        <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-4 md:mx-0 md:px-0">
          {liveFixtures.length > 0 ? (
            liveFixtures
              .slice(0, 6)
              .map((fixture, index) => (
                <LiveMatchCard
                  featured={index === 0}
                  saved={error || Boolean(feedIssue) || stale}
                  fixture={fixture}
                  insight={insightFor(fixture.id)}
                  key={fixture.id}
                />
              ))
          ) : error || feedIssue ? (
            <StatePanel
              action={
                <>
                  <Button disabled={loading} onClick={() => void loadLive()}>
                    {loading ? "กำลังโหลด…" : "ลองอีกครั้ง"}
                  </Button>
                  {feedIssue && <LatestResultsButton onClick={() => board.current?.showLatest()} />}
                </>
              }
              className="w-full border-destructive/60 bg-destructive/10"
              description={feedIssue ?? "ไม่สามารถยืนยันสถานะแมตช์สดได้ในขณะนี้"}
              icon={Radio}
              title={dailyLimit ? "รออัปเดตผลสดรอบใหม่" : "เชื่อมต่อ Live Score ไม่สำเร็จ"}
            />
          ) : stale ? (
            <StatePanel
              action={<LatestResultsButton onClick={() => board.current?.showLatest()} />}
              className="w-full"
              description="ดูโปรแกรมวันนี้ด้านล่าง หรือเปิดผลการแข่งขันล่าสุดที่บันทึกไว้"
              icon={Radio}
              title="กำลังรอผลสดรอบถัดไป"
            />
          ) : (
            <StatePanel
              className="w-full"
              description="ดูผลและโปรแกรมด้านล่าง สกอร์จะอัปเดตเมื่อได้รับข้อมูลรอบถัดไป"
              icon={Radio}
              title="ยังไม่มีการแข่งขันสด"
            />
          )}
        </div>
      </section>
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-10 lg:col-span-8">
          <HomeFixtureBoard
            ref={board}
            onTodayPage={updateCalendar}
            initial={{ data: initialFixtures, nextCursor: initialNextCursor, feed: initialFeed }}
            initialError={initialError}
            todayKey={todayKey}
          />
          <FeaturedNews articles={news} mode={newsMode} feedStatus={newsStatus} />
        </div>
        <aside className="flex min-w-0 flex-col lg:col-span-4">
          <AiMatchSpotlight
            fixture={featuredFixture}
            saved={Boolean(featuredFixture?.isLive && (error || feedIssue || stale))}
            insight={featuredFixture ? insightFor(featuredFixture.id) : undefined}
          />
        </aside>
      </section>
    </main>
  );
}
