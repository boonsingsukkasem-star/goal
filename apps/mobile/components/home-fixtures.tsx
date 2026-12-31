import type {
  FixtureListQueryDto,
  FootballFixturePage,
  FootballFixturePageDataItem,
} from "@goal-app/api-client";
import { semanticColors } from "@goal-app/design-tokens";
import {
  defaultTimeZone,
  getBangkokDayWindow,
  groupHomeFixtures,
  homeFixtureQuery,
  liveHomeQuery,
  shiftHomeDate,
  type HomeFixtureFilter,
} from "@goal-app/config";
import { Link, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";
import { feedWarning, liveCheckInfo } from "@/lib/fixture-status";
import { useBangkokDay } from "@/lib/use-bangkok-day";
import { FixtureList } from "./fixture-list";
import { LatestResultsButton } from "./latest-results-button";

const filters = [
  ["all", "ทั้งหมด", "All"],
  ["live", "สด", "Live"],
  ["finished", "จบแล้ว", "Finished"],
  ["upcoming", "โปรแกรมถัดไป", "Upcoming"],
] as const;

function shortDate(day: string, en: boolean) {
  return new Date(getBangkokDayWindow(day).from).toLocaleDateString(en ? "en-GB" : "th-TH", {
    timeZone: defaultTimeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function HomeFixtures({ en }: { en: boolean }) {
  const today = useBangkokDay();
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState<HomeFixtureFilter>("all");
  const day = selected ?? today;
  const selectDay = (date: string) => {
    if (
      (filter === "live" && date !== today) ||
      (filter === "finished" && date > today) ||
      (filter === "upcoming" && date < today)
    )
      setFilter("all");
    setSelected(date === today ? undefined : date);
  };
  function selectFilter(value: HomeFixtureFilter) {
    if (
      value === "live" ||
      (value === "finished" && day > today) ||
      (value === "upcoming" && day < today)
    )
      setSelected(undefined);
    setFilter(value);
  }
  return (
    <>
      <View className="mt-5 gap-2 border border-border bg-surface p-2">
        <View className="flex-row items-center justify-between">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={en ? "Previous day" : "วันก่อนหน้า"}
            className="size-11 items-center justify-center"
            onPress={() => selectDay(shiftHomeDate(day, -1))}
          >
            <Text className="text-2xl text-primary">‹</Text>
          </Pressable>
          <Text className="font-headline-thai text-lg text-foreground">{shortDate(day, en)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={en ? "Next day" : "วันถัดไป"}
            className="size-11 items-center justify-center"
            onPress={() => selectDay(shiftHomeDate(day, 1))}
          >
            <Text className="text-2xl text-primary">›</Text>
          </Pressable>
        </View>
        <View className="flex-row">
          {(en ? ["Yesterday", "Today", "Tomorrow"] : ["เมื่อวาน", "วันนี้", "พรุ่งนี้"]).map(
            (label, i) => {
              const date = shiftHomeDate(today, i - 1);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: date === day }}
                  key={label}
                  onPress={() => selectDay(date)}
                  className="min-h-11 flex-1 items-center justify-center"
                >
                  <Text
                    className={
                      date === day ? "font-headline-thai text-primary" : "font-body-thai text-muted"
                    }
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            },
          )}
        </View>
        <View className="flex-row gap-1">
          {filters.map(([value, th, english]) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === value }}
              onPress={() => selectFilter(value)}
              style={{ flex: value === "upcoming" ? 1.45 : value === "live" ? 0.8 : 1 }}
              className={
                filter === value
                  ? "min-h-12 items-center justify-center bg-primary px-1"
                  : "min-h-12 items-center justify-center border border-border px-1"
              }
            >
              <Text
                className={
                  filter === value
                    ? "text-center font-headline-thai text-sm text-primary-foreground"
                    : "text-center font-headline-thai text-sm text-foreground"
                }
              >
                {en ? english : th}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Results key={day + filter} day={day} today={today} en={en} filter={filter} />
    </>
  );
}

// The live strip and calendar fail independently. A changed day or filter remounts
// the results, cancelling outstanding requests and their pagination cursors.
function usePage(day: string, mode: HomeFixtureFilter | "spotlight" | null) {
  const [page, setPage] = useState<FootballFixturePage>();
  const [error, setError] = useState<"refresh" | "more" | null>(null);
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const pages = useRef(1);
  const range = useRef<FixtureListQueryDto | null>(null);
  const load = useCallback(
    async (cursor?: string) => {
      if (!mode || pending.current) return;
      const controller = new AbortController();
      pending.current = controller;
      const now = new Date(Date.now());
      const query =
        cursor && range.current
          ? range.current
          : mode === "spotlight"
            ? liveHomeQuery(now)
            : { ...homeFixtureQuery(day, mode, now), limit: 10 };
      const count = cursor ? 1 : pages.current;
      setLoading(true);
      try {
        let next = cursor;
        let result: FootballFixturePage;
        const rows: FootballFixturePageDataItem[] = [];
        let fetched = 0;
        do {
          result = await goalApi.listFootballFixtures(
            { ...query, cursor: next },
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          rows.push(...result.data);
          next = result.nextCursor ?? undefined;
          fetched++;
        } while (next && fetched < count);
        range.current = query;
        pages.current = cursor ? pages.current + 1 : fetched;
        setPage((previous) => ({
          ...result,
          data: [
            ...new Map(
              [...(cursor ? (previous?.data ?? []) : []), ...rows].map((row) => [row.id, row]),
            ).values(),
          ],
        }));
        setError(null);
      } catch {
        if (!controller.signal.aborted) setError(cursor ? "more" : "refresh");
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [day, mode],
  );
  useFocusEffect(
    useCallback(() => {
      if (!mode) return;
      let timer: ReturnType<typeof setInterval> | undefined;
      function pause() {
        clearInterval(timer);
        pending.current?.abort();
        pending.current = null;
      }
      function resume(state: string) {
        pause();
        if (state === "background" || state === "inactive") return;
        void load();
        timer = setInterval(() => void load(), 30000);
      }
      const sub = AppState.addEventListener("change", resume);
      resume(AppState.currentState);
      return () => {
        sub.remove();
        pause();
      };
    }, [load, mode]),
  );
  return { page, error, loading, load };
}

function Results({
  day,
  today,
  en,
  filter,
}: {
  day: string;
  today: string;
  en: boolean;
  filter: HomeFixtureFilter;
}) {
  const showSpotlight = filter === "all" && day === today;
  const spotlight = usePage(day, showSpotlight ? "spotlight" : null);
  const calendar = usePage(day, filter);
  const liveOnly = filter === "live";
  const live = liveOnly ? calendar : spotlight;
  // A calendar response can confirm the result while the last live check is still cached.
  const settled = new Set(
    (showSpotlight ? (calendar.page?.data ?? []) : [])
      .filter((row) =>
        ["FT", "AET", "PEN", "AWD", "WO", "CANC", "ABD", "PST"].includes(row.state.code ?? ""),
      )
      .map((row) => row.id),
  );
  const liveRows = (live.page?.data ?? []).filter((row) => !settled.has(row.id));
  const recorded = liveRows.some((row) => row.scoreObservedAt);
  const liveIds = new Set(liveRows.map((row) => row.id));
  const liveIssue = feedWarning(live.page?.feed, true, en);
  const timing = liveCheckInfo(live.page?.feed, en);
  const warning = liveOnly ? null : feedWarning(calendar.page?.feed, false, en);
  const rows = liveOnly ? [] : (calendar.page?.data ?? []).filter((row) => !liveIds.has(row.id));
  const groups = groupHomeFixtures(rows);
  const empty = calendar.page && !calendar.page.nextCursor && !rows.length && !liveRows.length;
  const liveUncertain = liveOnly
    ? liveIssue
    : showSpotlight && (!spotlight.page || spotlight.error || liveIssue);
  const heading = recorded
    ? en
      ? "Saved scores"
      : "สกอร์ที่บันทึกไว้"
    : liveRows.length
      ? liveIssue || live.error
        ? "LAST CHECK"
        : "LIVE NOW"
      : "TODAY";
  const tomorrow = shiftHomeDate(day, 1);
  const retry = (source: typeof calendar) => (
    <Pressable
      accessibilityRole="button"
      className="min-h-11 justify-center"
      onPress={() => void source.load()}
    >
      <Text className="font-body-thai text-primary">
        {en ? "Could not update scores · Retry" : "โหลดผลฟุตบอลไม่ได้ · ลองใหม่"}
      </Text>
    </Pressable>
  );
  return (
    <View className="mt-4 gap-3">
      {(showSpotlight || liveRows.length > 0) && (
        <View className="flex-row items-center justify-between border-b border-border pb-2">
          <Text className="flex-1 font-headline-thai text-lg text-foreground">{heading}</Text>
          <Link
            className="py-3 font-label text-xs text-primary"
            href={{
              pathname: liveOnly || liveRows.length ? "/live" : "/fixtures",
              params: en ? { language: "en" } : {},
            }}
          >
            VIEW ALL
          </Link>
        </View>
      )}
      {spotlight.error && retry(spotlight)}
      {timing && <Text className="font-body-thai text-sm text-muted">{timing}</Text>}
      {liveIssue && <Text className="font-body-thai text-primary">{liveIssue}</Text>}
      {liveRows.length > 0 && (
        <FixtureList en={en} fixtures={liveRows} saved={Boolean(liveIssue || live.error)} />
      )}
      {calendar.error === "refresh" && retry(calendar)}
      {warning && warning !== liveIssue && (
        <Text className="font-body-thai text-primary">{warning}</Text>
      )}
      {!calendar.page && calendar.loading && <ActivityIndicator color={semanticColors.primary} />}
      {empty && !warning && !calendar.error && !liveUncertain && (
        <Text className="border border-border bg-surface p-5 text-center font-body-thai text-muted">
          {liveOnly
            ? en
              ? "No live matches now"
              : "ไม่มีการแข่งขันสดในช่วงนี้"
            : filter === "finished"
              ? en
                ? "No finished matches in this period"
                : "ยังไม่มีผลการแข่งขันในช่วงนี้"
              : en
                ? "No fixtures for this period"
                : "ยังไม่มีโปรแกรมในช่วงนี้"}
        </Text>
      )}
      {groups.map((group, index) => {
        const early = filter !== "upcoming" && group.date === tomorrow;
        return (
          <View key={group.key} className="gap-2">
            {group.date !== groups[index - 1]?.date &&
              (group.date !== day || liveRows.length > 0 || filter === "upcoming") && (
                <Text
                  accessibilityRole="header"
                  className="mt-2 border-b border-border pb-2 font-headline-thai text-sm text-muted"
                >
                  {early
                    ? (day === today
                        ? en
                          ? "Tomorrow morning"
                          : "เช้ามืดพรุ่งนี้"
                        : shortDate(group.date, en)) + (en ? " · Before 06:00" : " · ก่อน 06:00 น.")
                    : shortDate(group.date, en)}
                </Text>
              )}
            <FixtureList
              fixtures={group.fixtures}
              en={en}
              saved={Boolean(calendar.error || feedWarning(calendar.page?.feed, true, en))}
            />
          </View>
        );
      })}
      {!!calendar.page?.nextCursor && (
        <Pressable
          accessibilityRole="button"
          disabled={calendar.loading}
          className="min-h-12 items-center justify-center border border-primary"
          onPress={() => void calendar.load(calendar.page?.nextCursor ?? undefined)}
        >
          <Text className="font-body-thai text-primary">
            {calendar.loading
              ? en
                ? "Loading…"
                : "กำลังโหลด…"
              : calendar.error === "more"
                ? en
                  ? "Retry loading more"
                  : "ลองโหลดเพิ่มอีกครั้ง"
                : en
                  ? "Load more"
                  : "โหลดเพิ่ม"}
          </Text>
        </Pressable>
      )}
      {(empty || (!calendar.page && calendar.error)) && <LatestResultsButton en={en} />}
    </View>
  );
}
