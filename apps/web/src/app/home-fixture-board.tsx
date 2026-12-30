"use client";

import type { FootballFixturePage } from "@goal-app/api-client";
import { getDateKey } from "@goal-app/config";
import { NavArrowLeft, NavArrowRight } from "iconoir-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { FootballEntityAvatar } from "@/components/football/entity-avatar";
import { getFixtureTeams } from "@/components/score/score-components";
import { Button } from "@/components/ui/button";
import { StatePanel } from "@/components/shared/state-panel";
import { goalApi } from "@/lib/api";
import { feedIssueMessage, fixtureStatus, isFixtureUpcoming } from "@/lib/fixture-status";
import {
  groupHomeFixtures,
  homeDateLabel,
  homeFixtureQuery,
  shiftHomeDate,
  type HomeFixtureFilter,
} from "./home-fixture-model";

const filters: { value: HomeFixtureFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "live", label: "Live" },
  { value: "finished", label: "จบแล้ว" },
  { value: "upcoming", label: "โปรแกรมถัดไป" },
];
type Selection = { date: string; filter: HomeFixtureFilter };

export function HomeFixtureBoard({
  initial,
  initialError = false,
  initialFilter = "all",
  todayKey,
}: {
  initial: FootballFixturePage;
  initialError?: boolean;
  initialFilter?: HomeFixtureFilter;
  todayKey: string;
}) {
  const [today, setToday] = useState(todayKey);
  const [selection, setSelection] = useState<Selection>({ date: todayKey, filter: initialFilter });
  const [page, setPage] = useState(initial);
  const [failure, setFailure] = useState<{ cursor?: string } | null>(initialError ? {} : null);
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const pages = useRef(1);

  const load = useCallback(
    async (
      target: Selection,
      options: { cursor?: string; background?: boolean; reset?: boolean } = {},
    ) => {
      if (options.background && pending.current) return;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      if (!options.background) setLoading(true);
      const count = options.cursor || options.reset ? 1 : pages.current;
      try {
        let cursor = options.cursor;
        const rows: FootballFixturePage["data"] = [];
        let nextCursor: string | null = null;
        let feed: FootballFixturePage["feed"];
        const query = homeFixtureQuery(target.date, target.filter);
        for (let index = 0; index < count; index += 1) {
          const result = await goalApi().listFootballFixtures(
            { ...query, cursor },
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          rows.push(...result.data);
          feed = result.feed;
          nextCursor = result.nextCursor;
          if (!nextCursor) break;
          cursor = nextCursor;
        }
        setPage((previous) => ({
          data: [
            ...new Map(
              (options.cursor ? [...previous.data, ...rows] : rows).map((fixture) => [
                fixture.id,
                fixture,
              ]),
            ).values(),
          ],
          nextCursor,
          feed,
        }));
        if (options.cursor) pages.current += 1;
        setFailure(null);
      } catch {
        if (!controller.signal.aborted) setFailure({ cursor: options.cursor });
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [],
  );

  const select = useCallback(
    (next: Selection) => {
      setSelection(next);
      setPage({ data: [], nextCursor: null });
      setFailure(null);
      pages.current = 1;
      void load(next, { reset: true });
    },
    [load],
  );

  function selectDate(date: string) {
    const filter = selection.filter;
    const incompatible =
      (filter === "live" && date !== today) ||
      (filter === "finished" && date > today) ||
      (filter === "upcoming" && date < today);
    select({ date, filter: incompatible ? "all" : filter });
  }

  function selectFilter(filter: HomeFixtureFilter) {
    const date = selection.date;
    const useToday =
      filter === "live" ||
      (filter === "finished" && date > today) ||
      (filter === "upcoming" && date < today);
    select({ date: useToday ? today : date, filter });
  }

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      const currentDay = getDateKey();
      if (currentDay !== today) {
        setToday(currentDay);
        if (selection.date === today) {
          select({ ...selection, date: currentDay });
          return;
        }
      }
      void load(selection, { background: true, cursor: failure?.cursor });
    };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [failure?.cursor, load, select, selection, today]);

  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [],
  );

  const feedIssue = feedIssueMessage(page.feed?.issueCode);
  const groups = groupHomeFixtures(page.data);
  const tomorrow = shiftHomeDate(selection.date, 1);

  return (
    <section aria-label="ผลบอลและโปรแกรมการแข่งขัน" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-label text-xs font-bold tracking-[0.16em] text-primary uppercase">
            Match calendar
          </p>
          <h2 className="mt-1 text-2xl font-bold">ผลบอลและโปรแกรม</h2>
        </div>
        <span className="text-xs text-muted-foreground">เวลาไทย · แสดงข้อมูลที่ซิงก์ล่าสุด</span>
      </div>
      <div className="space-y-4 border border-border bg-surface p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <Button
            aria-label="วันก่อนหน้า"
            onClick={() => selectDate(shiftHomeDate(selection.date, -1))}
            size="icon"
            variant="ghost"
          >
            <NavArrowLeft />
          </Button>
          <div className="min-w-0 text-center">
            <p className="font-semibold">{homeDateLabel(selection.date, today)}</p>
            <label className="mt-1 block text-xs text-muted-foreground">
              <span className="sr-only">เลือกวันที่แข่งขัน</span>
              <input
                aria-label="เลือกวันที่แข่งขัน"
                className="max-w-full bg-transparent text-center [color-scheme:dark]"
                type="date"
                value={selection.date}
                onChange={(event) => {
                  const value = event.target.value;
                  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) selectDate(value);
                }}
              />
            </label>
          </div>
          <Button
            aria-label="วันถัดไป"
            onClick={() => selectDate(shiftHomeDate(selection.date, 1))}
            size="icon"
            variant="ghost"
          >
            <NavArrowRight />
          </Button>
        </div>
        <div className="flex items-center justify-center gap-2">
          {[-1, 0, 1].map((offset) => (
            <Button
              key={offset}
              onClick={() => selectDate(shiftHomeDate(today, offset))}
              size="sm"
              variant="ghost"
            >
              {offset === -1 ? "เมื่อวาน" : offset === 0 ? "วันนี้" : "พรุ่งนี้"}
            </Button>
          ))}
        </div>
        <div aria-label="สถานะการแข่งขัน" className="grid grid-cols-4 gap-1" role="group">
          {filters.map((filter) => (
            <Button
              aria-pressed={selection.filter === filter.value}
              className="px-1 text-xs whitespace-normal sm:text-sm"
              key={filter.value}
              onClick={() => selectFilter(filter.value)}
              variant={selection.filter === filter.value ? "default" : "ghost"}
            >
              {filter.label}
            </Button>
          ))}
        </div>
      </div>
      {selection.filter === "upcoming" && (
        <p className="text-sm text-muted-foreground">
          โปรแกรมถัดไปตามช่วงวันที่ที่ผู้ให้บริการเปิดให้เข้าถึง แยกตามวัน รายการ และรอบ
        </p>
      )}
      {page.feed && (
        <p className="text-xs leading-relaxed text-muted-foreground" role="status">
          API-Football ·{" "}
          {feedIssue ? (
            <span className="font-semibold text-foreground">
              {feedIssue} · แสดงเฉพาะข้อมูลที่บันทึกไว้
            </span>
          ) : page.feed.plan === "free" ? (
            "แพ็กเกจ Free ดึงโปรแกรมได้ตั้งแต่เมื่อวานถึงพรุ่งนี้ อัปเดตประมาณทุก 1 ชั่วโมง"
          ) : (
            `อัปเดตประมาณทุก ${page.feed.refreshSeconds} วินาที`
          )}
          {page.feed.liveUpdatedAt &&
            ` · ตรวจผลล่าสุด ${new Intl.DateTimeFormat("th-TH", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(page.feed.liveUpdatedAt))}`}
        </p>
      )}
      {failure && (
        <div
          className="flex items-center justify-between gap-3 border border-destructive/50 p-3 text-sm"
          role="alert"
        >
          <span>
            {failure.cursor
              ? "โหลดการแข่งขันเพิ่มเติมไม่สำเร็จ"
              : page.data.length
                ? "อัปเดตไม่สำเร็จ กำลังแสดงข้อมูลล่าสุดที่โหลดได้"
                : "โหลดการแข่งขันไม่สำเร็จ"}
          </span>
          <Button
            disabled={loading}
            onClick={() => void load(selection, { cursor: failure.cursor })}
            size="sm"
            variant="outline"
          >
            ลองอีกครั้ง
          </Button>
        </div>
      )}
      <div aria-busy={loading} aria-live="polite" className="space-y-6">
        {loading && page.data.length === 0 ? (
          <p className="py-12 text-center text-muted-foreground" role="status">
            กำลังโหลดการแข่งขัน…
          </p>
        ) : !failure && groups.length === 0 ? (
          <StatePanel
            title={
              feedIssue
                ? "ยังยืนยันข้อมูลการแข่งขันไม่ได้"
                : selection.filter === "live"
                  ? "ไม่มีการแข่งขันสดในช่วงนี้"
                  : selection.filter === "finished"
                    ? "ยังไม่มีผลการแข่งขันในช่วงนี้"
                    : "ยังไม่มีโปรแกรมในช่วงนี้"
            }
            description={
              feedIssue
                ? "ขณะนี้ไม่มีข้อมูลที่บันทึกไว้สำหรับช่วงนี้ ระบบจะลองเชื่อมต่อใหม่อัตโนมัติ"
                : page.feed?.plan === "free"
                  ? "แพ็กเกจปัจจุบันดึงข้อมูลใหม่ได้เฉพาะเมื่อวาน วันนี้ และพรุ่งนี้ วันที่อื่นอาจยังไม่เคยถูกบันทึก"
                  : "อาจไม่มีคู่แข่งในช่วงที่เลือก หรือข้อมูลยังไม่ถูกซิงก์ ลองเลือกวันอื่นหรือเปลี่ยนตัวกรอง"
            }
          />
        ) : null}
        {groups.map((group, index) => (
          <div key={group.key}>
            {(index === 0 || group.date !== groups[index - 1]?.date) && (
              <h3 className="mb-4 border-b border-border pb-2 text-sm font-semibold text-muted-foreground">
                {selection.filter !== "upcoming" && group.date === tomorrow
                  ? `เช้ามืด${homeDateLabel(group.date, today)} · ก่อน 06:00 น.`
                  : homeDateLabel(group.date, today)}
              </h3>
            )}
            <Link className="mb-3 flex items-center gap-3" href={`/league/${group.league.id}`}>
              <FootballEntityAvatar
                className="size-9 shrink-0 border-0 bg-transparent"
                imageUrl={group.league.imageUrl}
                name={group.league.name}
              />
              <div className="min-w-0 flex-1">
                <h4 className="font-semibold">{group.league.name}</h4>
                <p className="text-xs text-muted-foreground">
                  {[group.stage?.name, group.round?.name ? `รอบ ${group.round.name}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <NavArrowRight className="size-4" />
            </Link>
            <div className="space-y-2">
              {group.fixtures.map((fixture) => {
                const { home, away } = getFixtureTeams(fixture);
                const showScore = !isFixtureUpcoming(fixture);
                return (
                  <Link
                    aria-label={`${home.name} พบ ${away.name} · ${fixtureStatus(fixture)}`}
                    className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3 rounded-lg border border-border bg-surface px-3 py-4 transition-colors hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-primary sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:px-4"
                    href={`/match/${fixture.id}`}
                    key={fixture.id}
                  >
                    <span
                      className={`border-r border-border pr-3 text-center text-xs font-bold ${fixture.isLive ? "text-primary" : "text-muted-foreground"}`}
                    >
                      {fixtureStatus(fixture)}
                    </span>
                    <div className="space-y-2">
                      {[
                        { team: home, score: fixture.homeScore },
                        { team: away, score: fixture.awayScore },
                      ].map(({ team, score }) => (
                        <div className="flex items-center gap-3" key={team.id}>
                          <FootballEntityAvatar
                            className="size-7 shrink-0 border-0 bg-transparent"
                            imageUrl={team.imageUrl}
                            name={team.name}
                          />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-base">
                            {team.name}
                          </span>
                          {showScore && (
                            <span className="font-headline text-xl font-bold tabular-nums">
                              {score ?? "–"}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {page.nextCursor && !failure?.cursor && (
        <Button
          className="w-full"
          disabled={loading}
          onClick={() => void load(selection, { cursor: page.nextCursor! })}
          variant="outline"
        >
          {loading ? "กำลังโหลด…" : "โหลดการแข่งขันเพิ่มเติม"}
        </Button>
      )}
    </section>
  );
}
