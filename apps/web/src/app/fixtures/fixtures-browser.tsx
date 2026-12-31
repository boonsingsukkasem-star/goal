"use client";

import {
  listFootballFixtures,
  type FootballFixturePage,
  type FootballFixturePageDataItem,
} from "@goal-app/api-client";
import {
  calendarLiveExpiry,
  getBangkokDayWindow,
  getDateKey,
  getFixtureRange,
} from "@goal-app/config";
import {
  Calendar as CalendarDays,
  NavArrowDown,
  WarningTriangle as TriangleAlert,
} from "iconoir-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { FixtureCalendarRow } from "@/components/football/fixture-calendar-row";
import { StatePanel } from "@/components/shared/state-panel";
import { UnderlineTabs, type UnderlineTabItem } from "@/components/shared/underline-tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { calendarWarning } from "@/lib/fixture-status";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import { LatestResultsButton, SavedResultsDate, useLatestResultDate } from "../home-latest-results";

type RangeMode = "results" | "today" | "upcoming";
type FixtureView = {
  mode: RangeMode;
  day: string;
  range: { from: string; to: string };
  saved?: boolean;
};

function fixtureView(mode: RangeMode, now = new Date()): FixtureView {
  const range = getFixtureRange(mode, now);
  // Include today's completed games and remaining kickoffs in the status tabs.
  if (mode === "results") range.to = getFixtureRange("today", now).to;
  if (mode === "upcoming") range.from = now.toISOString();
  return { mode, day: getDateKey(now), range };
}

const rangeFilters: readonly UnderlineTabItem<RangeMode>[] = [
  { label: "ย้อนหลัง 30 วัน", value: "results" },
  { label: "วันนี้", value: "today" },
  { label: "ล่วงหน้า 30 วัน", value: "upcoming" },
];

function groupFixtures(fixtures: FootballFixturePageDataItem[]) {
  return Object.entries(
    fixtures.reduce<Record<string, FootballFixturePageDataItem[]>>((groups, fixture) => {
      const key = getDateKey(new Date(fixture.startsAt));
      groups[key] = [...(groups[key] ?? []), fixture];
      return groups;
    }, {}),
  );
}

export function FixturesBrowser({
  initial,
  initialError,
  initialRange,
}: {
  initial: FootballFixturePage;
  initialError: boolean;
  initialRange: { from: string; to: string };
}) {
  const [fixtures, setFixtures] = useState(initial.data);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [view, setView] = useState<FixtureView>(() => ({
    mode: "today",
    day: getDateKey(new Date(initialRange.from)),
    range: initialRange,
  }));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [scheduleIssue, setFeedIssue] = useState(() => calendarWarning(initial.feed));
  const [liveUntil, setLiveUntil] = useState(() => calendarLiveExpiry(initial));
  const expired = liveUntil === 0;
  const feedIssue = scheduleIssue ?? (expired ? "ผลสดอาจล่าช้า" : null);
  useEffect(() => {
    if (liveUntil == null || expired) return;
    const timer = window.setTimeout(
      () => setLiveUntil((current) => (current === liveUntil ? 0 : current)),
      Math.max(0, liveUntil - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [liveUntil, expired]);
  const pending = useRef<AbortController | null>(null);
  const { findLatest, finding, notice, resetLatest } = useLatestResultDate(pending);

  const load = useCallback(
    async (target: FixtureView, nextCursor?: string) => {
      resetLatest();
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      setLoading(true);
      setError(false);
      if (!nextCursor) {
        setView(target);
        setFixtures([]);
        setLiveUntil(null);
        setCursor(null);
        if (!target.saved) setFeedIssue(null);
      }
      try {
        configureGoalBrowserApi({ optionalAuth: true });
        const result = await listFootballFixtures(
          {
            cursor: nextCursor,
            ...target.range,
            limit: 50,
            order: target.mode === "results" ? "desc" : "asc",
            status:
              target.mode === "results"
                ? "finished"
                : target.mode === "upcoming"
                  ? "upcoming"
                  : undefined,
          },
          { signal: request.signal },
        );
        if (request.signal.aborted) return;
        setFixtures((current) => (nextCursor ? [...current, ...result.data] : result.data));
        setCursor(result.nextCursor);
        setLiveUntil((previous) => calendarLiveExpiry(result, nextCursor ? previous : null));
        if (!target.saved || result.feed?.issueCode) setFeedIssue(calendarWarning(result.feed));
      } catch {
        if (!request.signal.aborted) setError(true);
      } finally {
        if (pending.current === request) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [resetLatest],
  );

  useEffect(() => {
    if (view.saved || finding) return;
    const checkDay = () => {
      if (document.visibilityState !== "hidden" && getDateKey() !== view.day) {
        void load(fixtureView(view.mode));
      }
    };
    const timer = window.setInterval(checkDay, 15_000);
    document.addEventListener("visibilitychange", checkDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkDay);
    };
  }, [finding, load, view]);

  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [],
  );

  return (
    <main className="goal-score-shell goal-discovery-grid min-h-screen">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8 sm:py-12">
        <header>
          <p className="font-label text-xs font-bold tracking-[0.2em] text-primary uppercase">
            Match calendar
          </p>
          <h1 className="mt-2 font-headline text-4xl uppercase sm:text-6xl">ผลบอลและโปรแกรม</h1>
          <p className="mt-3 max-w-2xl text-sm text-muted-foreground sm:text-base">
            เช็กผลย้อนหลัง การแข่งขันวันนี้ และโปรแกรมฟุตบอลล่วงหน้าในที่เดียว
          </p>
          <UnderlineTabs
            ariaLabel="ช่วงการแข่งขัน"
            className="mt-6"
            itemClassName="min-w-0 px-2 sm:w-40 sm:px-4"
            items={rangeFilters}
            onValueChange={(mode) => mode && void load(fixtureView(mode))}
            value={view.saved ? "" : view.mode}
          />
        </header>

        <section aria-busy={loading || finding} aria-live="polite" className="mt-7">
          {view.saved && <SavedResultsDate date={view.day} />}
          {feedIssue && (
            <p role="status" className="mb-4 text-sm text-muted-foreground">
              {feedIssue} · แสดงเฉพาะข้อมูลที่บันทึกไว้
              <button
                type="button"
                className="ml-3 font-semibold text-foreground underline"
                disabled={loading || finding}
                onClick={() => void load(view)}
              >
                โหลดตารางอีกครั้ง
              </button>
            </p>
          )}
          {error && (
            <Alert className="mb-4 items-center" variant="destructive">
              <TriangleAlert className="size-5 text-primary" />
              <div className="col-start-2 flex min-w-0 items-center justify-between gap-3">
                <AlertDescription className="col-start-auto text-current">
                  โหลดโปรแกรมการแข่งขันไม่สำเร็จ
                </AlertDescription>
                <Button
                  className="text-current"
                  disabled={loading}
                  onClick={() => void load(view, cursor ?? undefined)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  ลองใหม่
                </Button>
              </div>
            </Alert>
          )}
          {notice && (
            <p className="mb-3 text-sm text-muted-foreground" role="status">
              {notice}
            </p>
          )}
          {(loading || finding) && fixtures.length === 0 ? (
            <div className="flex min-h-56 items-center justify-center gap-3 border border-border bg-surface/90 font-label text-sm text-muted-foreground">
              <Spinner className="size-5 text-primary" /> กำลังโหลดการแข่งขัน…
            </div>
          ) : error && fixtures.length === 0 ? null : fixtures.length === 0 ? (
            <StatePanel
              action={
                feedIssue ? (
                  <LatestResultsButton
                    onClick={() =>
                      void findLatest((day) => {
                        void load({
                          mode: "results",
                          day,
                          range: getBangkokDayWindow(day),
                          saved: true,
                        });
                      })
                    }
                  />
                ) : undefined
              }
              className="min-h-56 border border-border bg-surface/90"
              description="ลองเลือกช่วงเวลาอื่นเพื่อดูผลการแข่งขันหรือโปรแกรมล่วงหน้า"
              icon={CalendarDays}
              title={feedIssue ? "ยังยืนยันข้อมูลการแข่งขันไม่ได้" : "ไม่มีการแข่งขันในช่วงนี้"}
            />
          ) : (
            <div className="space-y-8">
              {groupFixtures(fixtures).map(([date, rows]) => (
                <section key={date}>
                  <h2 className="sticky top-16 z-20 border-l-4 border-primary bg-[#1a1b1f] px-4 py-2 font-label text-xs font-bold tracking-[0.08em] text-foreground shadow-md sm:text-sm">
                    {new Date(`${date}T00:00:00+07:00`).toLocaleDateString("th-TH", {
                      dateStyle: "full",
                      timeZone: "Asia/Bangkok",
                    })}
                  </h2>
                  <div className="divide-y divide-border border border-border bg-surface shadow-lg">
                    {rows.map((fixture) => (
                      <FixtureCalendarRow
                        fixture={fixture}
                        key={fixture.id}
                        saved={expired || error}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
          {cursor && !error && (
            <div className="flex justify-center pt-8">
              <Button
                className="min-w-52"
                disabled={loading}
                onClick={() => void load(view, cursor)}
                type="button"
                variant="outline"
              >
                {loading ? <Spinner /> : <NavArrowDown className="size-4" />}
                {loading ? "กำลังโหลด…" : "โหลดเพิ่มเติม"}
              </Button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
