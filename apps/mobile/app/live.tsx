import type { FootballFixturePageDataItem } from "@goal-app/api-client";
import { StatusBar } from "expo-status-bar";
import { Link, useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { LatestResultsButton } from "@/components/latest-results-button";
import { goalApi } from "@/lib/api";
import { feedWarning } from "@/lib/fixture-status";

export default function LiveScreen() {
  const [fixtures, setFixtures] = useState<FootballFixturePageDataItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const focused = useIsFocused();
  const [pages, setPages] = useState(1);
  const [more, setMore] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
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
          if (i === 0) setWarning(feedWarning(page.feed, true));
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
          <Link href="/" className="font-headline text-2xl text-foreground">
            GOAL
          </Link>
          <View className="rounded-full bg-primary px-3 py-1.5">
            <Text className="font-label text-xs text-black">● LIVE</Text>
          </View>
        </View>
        <Text className="mt-8 font-label text-xs tracking-[3px] text-accent">MATCH CENTRE</Text>
        <Text className="mt-2 font-headline-thai text-5xl text-foreground">ฟุตบอลวันนี้</Text>
        <Text className="mt-2 font-body-thai text-[#D9CFAC]">ผลสด โปรแกรม และเหตุการณ์สำคัญ</Text>

        {warning && <Text className="mt-5 font-body-thai text-primary">{warning}</Text>}
        {error && fixtures.length > 0 && (
          <View className="mt-6 flex-row items-center justify-between rounded-2xl border border-primary/40 bg-surface px-4 py-3">
            <Text className="flex-1 font-body-thai text-sm text-foreground">
              ข้อมูลล่าสุดอาจล่าช้า กำลังเชื่อมต่อใหม่
            </Text>
            <Pressable accessibilityRole="button" onPress={() => setRetryKey((value) => value + 1)}>
              <Text className="font-label text-sm text-primary">ลองใหม่</Text>
            </Pressable>
          </View>
        )}

        {loading ? (
          <ActivityIndicator className="mt-16" color="#FFD700" />
        ) : error && fixtures.length === 0 ? (
          <View className="mt-8 rounded-[28px] border border-primary/50 bg-surface p-7">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              โหลดข้อมูลการแข่งขันไม่ได้
            </Text>
            <Text className="mt-2 text-center font-body-thai text-sm leading-6 text-muted">
              กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง
            </Text>
            <Pressable
              accessibilityRole="button"
              className="mx-auto mt-5 rounded-full bg-primary px-6 py-3"
              onPress={() => {
                setLoading(true);
                setRetryKey((value) => value + 1);
              }}
            >
              <Text className="font-label text-sm text-black">ลองใหม่</Text>
            </Pressable>
          </View>
        ) : fixtures.length === 0 && !warning ? (
          <View className="mt-8 rounded-[28px] border border-border bg-surface p-7">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              ยังไม่มีการแข่งขันสด
            </Text>
            <Text className="mt-2 text-center font-body-thai text-sm leading-6 text-muted">
              หน้านี้จะแสดงเฉพาะแมตช์ที่กำลังแข่งขันและอัปเดตอัตโนมัติทุก 10 วินาที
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
                          fixture.isLive
                            ? "font-label text-xs text-accent"
                            : "font-label text-xs text-muted"
                        }
                      >
                        {fixture.isLive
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
        {!loading && fixtures.length === 0 && <LatestResultsButton />}
        {more && !error && (
          <Pressable
            className="mt-6 items-center rounded-full border border-primary p-3"
            disabled={refreshing}
            onPress={() => setPages((n) => n + 1)}
          >
            <Text className="font-body-thai text-primary">
              {refreshing ? "กำลังโหลด…" : "ดูเพิ่มเติม"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
