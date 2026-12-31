import { semanticColors } from "@goal-app/design-tokens";
import type { FootballFixturePageDataItem } from "@goal-app/api-client";
import {
  defaultTimeZone,
  calendarLiveExpiry,
  getDateKey,
  getBangkokDayWindow,
  getFixtureRange,
} from "@goal-app/config";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { FixtureList } from "@/components/fixture-list";
import { ScoreShell } from "@/components/score-shell";
import { LatestResultsButton } from "@/components/latest-results-button";
import { goalApi } from "@/lib/api";
import { feedWarning } from "@/lib/fixture-status";
import { useBangkokDay } from "@/lib/use-bangkok-day";

type RangeMode = "results" | "today" | "upcoming" | "history";

export default function FixturesScreen() {
  const { date, status, language } = useLocalSearchParams<{
    date?: string;
    status?: string;
    language?: string;
  }>();
  const timestamp =
    typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? Date.parse(date + "T00:00:00Z")
      : NaN;
  const validDay =
    Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date
      ? date
      : undefined;
  const historyDate = status === "finished" ? validDay : undefined;
  return (
    <Calendar key={historyDate ?? "calendar"} historyDate={historyDate} en={language === "en"} />
  );
}

function Calendar({ historyDate, en }: { historyDate?: string; en: boolean }) {
  const locale = en ? "en-GB" : "th-TH";
  const [mode, setMode] = useState<RangeMode>(historyDate ? "history" : "today");
  const today = useBangkokDay();
  const [chosenDay, setChosenDay] = useState(historyDate);
  const dateKey = chosenDay ?? today;
  const [calendarWarning, setWarning] = useState<string | null>(null);
  const [liveUntil, setLiveUntil] = useState<number | null>(null);
  const expired = liveUntil === 0;
  const warning =
    calendarWarning ?? (expired ? (en ? "Live scores may be delayed." : "ผลสดอาจล่าช้า") : null);
  useEffect(() => {
    if (liveUntil == null || expired) return;
    const timer = setTimeout(
      () => setLiveUntil((current) => (current === liveUntil ? 0 : current)),
      Math.max(0, liveUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [liveUntil, expired]);
  const [fixtures, setFixtures] = useState<FootballFixturePageDataItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const currentRequest = useRef<AbortController | null>(null);
  const upcomingFrom = useRef("");
  const activeTab = mode === "history" ? "results" : mode;
  function shiftDay(offset: number) {
    const day = getDateKey(
      new Date(Date.parse(getBangkokDayWindow(dateKey).from) + offset * 86400000),
    );
    setChosenDay(mode === "today" && day === today ? undefined : day);
  }
  const load = async (selectedMode: RangeMode, day: string, nextCursor?: string) => {
    currentRequest.current?.abort();
    const request = new AbortController();
    currentRequest.current = request;
    setLoading(true);
    setError(false);
    if (!nextCursor) {
      setFixtures([]);
      setCursor(null);
      setWarning(null);
      setLiveUntil(null);
    }
    try {
      const finished = selectedMode === "results" || selectedMode === "history";
      const range =
        selectedMode === "today" || selectedMode === "history"
          ? getBangkokDayWindow(day)
          : getFixtureRange(selectedMode, new Date(getBangkokDayWindow(day).from));
      if (selectedMode === "results") range.to = getBangkokDayWindow(day).to;
      if (selectedMode === "upcoming") {
        // Keep a stable window for every page of the same query.
        if (!nextCursor) upcomingFrom.current = new Date(Date.now()).toISOString();
        range.from = upcomingFrom.current;
      }
      const result = await goalApi.listFootballFixtures(
        {
          ...range,
          status: finished ? "finished" : selectedMode === "upcoming" ? "upcoming" : undefined,
          cursor: nextCursor,
          limit: 50,
          order: finished ? "desc" : "asc",
        },
        { signal: request.signal },
      );
      if (request.signal.aborted) return;
      setFixtures((current) => (nextCursor ? [...current, ...result.data] : result.data));
      setCursor(result.nextCursor);
      setWarning(feedWarning(result.feed, false, en));
      setLiveUntil((previous) => calendarLiveExpiry(result, nextCursor ? previous : null));
    } catch {
      if (!request.signal.aborted) setError(true);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    void load(mode, dateKey);
    return () => currentRequest.current?.abort();
  }, [mode, dateKey]);

  return (
    <ScoreShell active="/fixtures" en={en}>
      <ScrollView contentContainerClassName="px-4 pb-10 pt-5">
        <Text className="font-label text-xs tracking-[2px] text-primary">MATCH CALENDAR</Text>
        <Text
          accessibilityRole="header"
          className={
            en
              ? "mt-2 font-headline text-4xl text-foreground"
              : "mt-2 font-headline-thai text-4xl text-foreground"
          }
        >
          {en ? "Fixtures & results" : "ผลบอลและโปรแกรม"}
        </Text>
        <View className="mt-5 flex-row gap-1">
          {(
            [
              ["results", en ? "RESULTS" : "ย้อนหลัง 30 วัน"],
              ["today", en ? "TODAY" : "วันนี้"],
              ["upcoming", en ? "UPCOMING" : "ล่วงหน้า 30 วัน"],
            ] as const
          ).map(([value, label]) => (
            <Pressable
              className={
                activeTab === value
                  ? "min-h-12 flex-1 items-center justify-center bg-primary px-1 py-2"
                  : "min-h-12 flex-1 items-center justify-center border border-border bg-surface px-1 py-2"
              }
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === value }}
              key={value}
              onPress={() => {
                setChosenDay(undefined);
                if (mode === value && dateKey === today) {
                  void load(mode, today);
                } else {
                  setMode(value);
                }
              }}
            >
              <Text
                className={`${en ? "font-label" : "font-headline-thai"} text-center ${activeTab === value ? "text-primary-foreground" : "text-muted"}`}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
        {(mode === "today" || mode === "history") && (
          <View className="mt-5 flex-row items-center justify-between">
            <Pressable
              accessibilityLabel={en ? "Previous day" : "วันก่อนหน้า"}
              className="p-3"
              onPress={() => shiftDay(-1)}
            >
              <Text className="text-xl text-primary">←</Text>
            </Pressable>
            <Text className="flex-1 text-center font-body-thai text-foreground">
              {mode === "history" ? (en ? "Previous results · " : "ผลการแข่งขันย้อนหลัง · ") : ""}
              {new Date(getBangkokDayWindow(dateKey).from).toLocaleDateString(locale, {
                dateStyle: "long",
                timeZone: defaultTimeZone,
              })}
            </Text>
            <Pressable
              accessibilityLabel={en ? "Next day" : "วันถัดไป"}
              disabled={mode === "history" && dateKey >= today}
              className="p-3"
              onPress={() => shiftDay(1)}
            >
              <Text className="text-xl text-primary">→</Text>
            </Pressable>
          </View>
        )}
        {warning && (
          <View className="mt-4">
            <Text className="font-body-thai text-primary">{warning}</Text>
            <Pressable
              accessibilityRole="button"
              disabled={loading}
              onPress={() => void load(mode, dateKey)}
              className="self-start py-3"
            >
              <Text className="font-body-thai text-foreground underline">
                {en ? "Refresh fixtures" : "โหลดตารางอีกครั้ง"}
              </Text>
            </Pressable>
          </View>
        )}
        {loading && fixtures.length === 0 ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : error && fixtures.length === 0 ? (
          <View className="mt-8 rounded-lg border border-primary/50 bg-surface p-6">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              {en ? "Could not load fixtures" : "โหลดโปรแกรมไม่ได้"}
            </Text>
            <Pressable
              className="mx-auto mt-4 bg-primary px-5 py-3"
              onPress={() => void load(mode, dateKey)}
            >
              <Text className="font-label text-primary-foreground">{en ? "Retry" : "ลองใหม่"}</Text>
            </Pressable>
          </View>
        ) : !warning && fixtures.length === 0 ? (
          <Text className="mt-8 rounded-md border border-border bg-surface p-6 text-center font-body-thai text-muted">
            {en ? "No matches listed for this period" : "ไม่มีการแข่งขันในช่วงนี้"}
          </Text>
        ) : (
          <View className="mt-7 gap-3">
            <FixtureList fixtures={fixtures} en={en} calendar saved={expired || error} />
          </View>
        )}
        {!loading && fixtures.length === 0 && (
          <LatestResultsButton
            en={en}
            key={mode + dateKey}
            onOpen={(date) => {
              if (mode === "history" && dateKey === date) void load(mode, date);
              else {
                setMode("history");
                setChosenDay(date);
              }
            }}
          />
        )}
        {cursor && (
          <Pressable
            className="mt-7 items-center border border-primary px-5 py-3"
            disabled={loading}
            onPress={() => void load(mode, dateKey, cursor)}
          >
            <Text className={en ? "font-label text-primary" : "font-body-thai text-primary"}>
              {loading
                ? en
                  ? "LOADING…"
                  : "กำลังโหลด…"
                : error
                  ? en
                    ? "Load failed · Retry"
                    : "โหลดไม่สำเร็จ · ลองใหม่"
                  : en
                    ? "LOAD MORE"
                    : "โหลดเพิ่ม"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </ScoreShell>
  );
}
