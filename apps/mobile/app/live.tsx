import { semanticColors } from "@goal-app/design-tokens";
import type { FootballFixturePage, FootballFixturePageDataItem } from "@goal-app/api-client";
import { Link, useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { FixtureList } from "@/components/fixture-list";
import { ScoreShell } from "@/components/score-shell";
import { LatestResultsButton } from "@/components/latest-results-button";
import { goalApi } from "@/lib/api";
import { feedWarning, liveCheckInfo } from "@/lib/fixture-status";

export default function LiveScreen() {
  const { language } = useLocalSearchParams<{ language?: string }>();
  const en = language === "en";
  const [fixtures, setFixtures] = useState<FootballFixturePageDataItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const focused = useIsFocused();
  const [pages, setPages] = useState(1);
  const [more, setMore] = useState(false);
  const [feed, setFeed] = useState<FootballFixturePage["feed"]>();
  const warning = feedWarning(feed, true, en);
  const recorded = fixtures.some((fixture) => fixture.scoreObservedAt);
  const timing = liveCheckInfo(feed, en);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!focused) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      setRefreshing(true);
      let cursor: string | undefined;
      const rows = new Map<number, FootballFixturePageDataItem>();
      try {
        for (let i = 0; i < pages; i++) {
          const page = await goalApi.listFootballFixtures({
            cursor,
            limit: 50,
            liveOnly: true,
            includeLastKnown: true,
            order: "asc",
          });
          if (!active) return;
          if (i === 0) setFeed(page.feed);
          for (const fixture of page.data) rows.set(fixture.id, fixture);
          cursor = page.nextCursor ?? undefined;
          if (!cursor) break;
        }
        setFixtures([...rows.values()]);
        setMore(Boolean(cursor));
        setError(false);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
          timer = setTimeout(refresh, 10_000);
        }
      }
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [focused, pages, retryKey]);

  return (
    <ScoreShell active="/live" en={en}>
      <ScrollView contentContainerClassName="px-4 pb-10 pt-5">
        <Text className="font-label text-xs tracking-[2px] text-primary">MATCH CENTRE</Text>
        <Text
          accessibilityRole="header"
          className={
            en
              ? "mt-2 font-headline text-4xl text-foreground"
              : "mt-2 font-headline-thai text-4xl text-foreground"
          }
        >
          {en ? "Live scores" : "ผลบอลสด"}
        </Text>
        {timing && <Text className="mt-5 font-body-thai text-sm text-muted">{timing}</Text>}
        {warning && <Text className="mt-5 font-body-thai text-primary">{warning}</Text>}
        {error && fixtures.length > 0 && (
          <View className="mt-6 flex-row items-center justify-between rounded-md border border-primary/40 bg-surface px-4 py-3">
            <Text className="flex-1 font-body-thai text-sm text-foreground">
              {en
                ? "Scores may be delayed. Reconnecting…"
                : "ข้อมูลล่าสุดอาจล่าช้า กำลังเชื่อมต่อใหม่"}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => setRetryKey((value) => value + 1)}>
              <Text className="font-label text-sm text-primary">{en ? "Retry" : "ลองใหม่"}</Text>
            </Pressable>
          </View>
        )}

        {loading ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : error && fixtures.length === 0 ? (
          <View className="mt-8 rounded-lg border border-primary/50 bg-surface p-7">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              {en ? "Could not load matches" : "โหลดข้อมูลการแข่งขันไม่ได้"}
            </Text>
            <Text className="mt-2 text-center font-body-thai text-sm leading-6 text-muted">
              {en
                ? "Check your connection and try again."
                : "กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง"}
            </Text>
            <Pressable
              accessibilityRole="button"
              className="mx-auto mt-5 bg-primary px-6 py-3"
              onPress={() => {
                setLoading(true);
                setRetryKey((value) => value + 1);
              }}
            >
              <Text className="font-label text-sm text-primary-foreground">
                {en ? "Retry" : "ลองใหม่"}
              </Text>
            </Pressable>
          </View>
        ) : fixtures.length === 0 && !warning ? (
          <View className="mt-8 rounded-lg border border-border bg-surface p-7">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              {en ? "No live matches at the last check" : "ไม่พบการแข่งขันสดในการตรวจครั้งล่าสุด"}
            </Text>
          </View>
        ) : (
          <View className="mt-7 gap-3">
            {recorded && (
              <View className="gap-1">
                <Text className="font-headline-thai text-xl text-foreground">
                  {en ? "Saved scores" : "สกอร์ที่บันทึกไว้"}
                </Text>
                <Text className="font-body-thai text-sm text-muted">
                  {en
                    ? "Recorded in Bangkok time. Scores may have changed."
                    : "เวลาไทยตามที่บันทึกแต่ละคู่ ผลอาจเปลี่ยนแล้ว"}
                </Text>
              </View>
            )}
            <FixtureList fixtures={fixtures} en={en} saved={Boolean(warning || error)} />
          </View>
        )}
        {!loading && (fixtures.length === 0 || recorded) && (
          <>
            <Link
              href={en ? "/fixtures?language=en" : "/fixtures"}
              className="mt-4 py-3 text-center font-body-thai text-primary"
            >
              {en ? "View today's fixtures" : "ดูโปรแกรมวันนี้"}
            </Link>
            <LatestResultsButton en={en} />
          </>
        )}
        {more && !error && (
          <Pressable
            className="mt-6 items-center border border-primary p-3"
            disabled={refreshing}
            onPress={() => setPages((n) => n + 1)}
          >
            <Text className="font-body-thai text-primary">
              {refreshing ? (en ? "Loading…" : "กำลังโหลด…") : en ? "Load more" : "ดูเพิ่มเติม"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </ScoreShell>
  );
}
