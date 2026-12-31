import type { FootballFixturePage, FootballFixturePageDataItem } from "@goal-app/api-client";
import { StatusBar } from "expo-status-bar";
import { Link, useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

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
    <SafeAreaView className="flex-1 bg-background">
      <StatusBar style="light" />
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <View className="flex-row items-center justify-between border-b border-border pb-4">
          <Link
            href={en ? "/?language=en" : "/"}
            className="font-headline text-2xl text-foreground"
          >
            GOAL
          </Link>
          <View className="rounded-full bg-primary px-3 py-1.5">
            <Text className="font-label text-xs text-black">
              {error || warning ? "LIVE SCORES" : "● LIVE"}
            </Text>
          </View>
        </View>
        <Text className="mt-8 font-label text-xs tracking-[3px] text-accent">MATCH CENTRE</Text>
        <Text className="mt-2 font-headline-thai text-5xl text-foreground">
          {en ? "Football today" : "ฟุตบอลวันนี้"}
        </Text>
        <Text className="mt-2 font-body-thai text-[#D9CFAC]">
          {en ? "Live scores, fixtures and key events" : "ผลสด โปรแกรม และเหตุการณ์สำคัญ"}
        </Text>

        {timing && <Text className="mt-5 font-body-thai text-sm text-muted">{timing}</Text>}
        {warning && <Text className="mt-5 font-body-thai text-primary">{warning}</Text>}
        {error && fixtures.length > 0 && (
          <View className="mt-6 flex-row items-center justify-between rounded-2xl border border-primary/40 bg-surface px-4 py-3">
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
          <ActivityIndicator className="mt-16" color="#FFD700" />
        ) : error && fixtures.length === 0 ? (
          <View className="mt-8 rounded-[28px] border border-primary/50 bg-surface p-7">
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
              className="mx-auto mt-5 rounded-full bg-primary px-6 py-3"
              onPress={() => {
                setLoading(true);
                setRetryKey((value) => value + 1);
              }}
            >
              <Text className="font-label text-sm text-black">{en ? "Retry" : "ลองใหม่"}</Text>
            </Pressable>
          </View>
        ) : fixtures.length === 0 && !warning ? (
          <View className="mt-8 rounded-[28px] border border-border bg-surface p-7">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              {en ? "No live matches at the last check" : "ไม่พบการแข่งขันสดในการตรวจครั้งล่าสุด"}
            </Text>
          </View>
        ) : (
          <View className="mt-7 gap-3">
            {fixtures.map((fixture) => {
              const home = fixture.participants.find((item) => item.location === "home")?.team;
              const away = fixture.participants.find((item) => item.location === "away")?.team;
              return (
                <Link
                  asChild
                  href={{ pathname: "/match/[fixtureId]", params: { fixtureId: fixture.id } }}
                  key={fixture.id}
                >
                  <Pressable className="rounded-[24px] border border-border bg-surface p-5">
                    <View className="mb-4 flex-row items-center justify-between">
                      <Text className="font-label text-xs text-muted">{fixture.league.name}</Text>
                      <Text
                        className={
                          fixture.isLive && !warning && !error
                            ? "font-label text-xs text-accent"
                            : "font-label text-xs text-muted"
                        }
                      >
                        {error || warning
                          ? en
                            ? "Saved score"
                            : "ข้อมูลที่บันทึกไว้"
                          : fixture.isLive
                            ? fixture.state.name || "LIVE"
                            : new Date(fixture.startsAt).toLocaleTimeString("th-TH", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                      </Text>
                    </View>
                    <View className="gap-3">
                      <View className="flex-row items-center justify-between">
                        <Text className="font-body-thai text-base text-foreground">
                          {home?.name ?? "Home"}
                        </Text>
                        <Text className="font-headline text-2xl text-foreground">
                          {fixture.homeScore ?? "–"}
                        </Text>
                      </View>
                      <View className="flex-row items-center justify-between">
                        <Text className="font-body-thai text-base text-foreground">
                          {away?.name ?? "Away"}
                        </Text>
                        <Text className="font-headline text-2xl text-foreground">
                          {fixture.awayScore ?? "–"}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                </Link>
              );
            })}
          </View>
        )}
        {!loading && fixtures.length === 0 && (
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
            className="mt-6 items-center rounded-full border border-primary p-3"
            disabled={refreshing}
            onPress={() => setPages((n) => n + 1)}
          >
            <Text className="font-body-thai text-primary">
              {refreshing ? (en ? "Loading…" : "กำลังโหลด…") : en ? "Load more" : "ดูเพิ่มเติม"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
