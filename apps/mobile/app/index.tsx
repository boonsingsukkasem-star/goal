import type { FootballFixturePageDataItem, NewsArticlePage } from "@goal-app/api-client";
import { defaultTimeZone, getFixtureRange } from "@goal-app/config";
import { Link, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { LegalLinks } from "@/components/legal-links";
import { LatestResultsButton } from "@/components/latest-results-button";
import { goalApi } from "@/lib/api";
import { newsWarning } from "@/lib/news-status";
import { feedWarning, fixtureLabel } from "@/lib/fixture-status";

function fixtureTeams(fixture: FootballFixturePageDataItem) {
  return {
    away: fixture.participants.find((item) => item.location === "away")?.team.name ?? "Away",
    home: fixture.participants.find((item) => item.location === "home")?.team.name ?? "Home",
  };
}

export default function HomeScreen() {
  const [fixtures, setFixtures] = useState<FootballFixturePageDataItem[]>([]);
  const [newsFeed, setNewsFeed] = useState<{
    page: NewsArticlePage;
    tab: "latest" | "trending";
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [warning, setWarning] = useState<string | null>(null);
  const [fixtureError, setFixtureError] = useState(false);
  const [newsError, setNewsError] = useState(false);
  const [newsLoading, setNewsLoading] = useState(true);
  const [retryKey, setRetryKey] = useState(0);
  const retry = () => setRetryKey((key) => key + 1);
  const [newsRetry, setNewsRetry] = useState(0);
  const retryNews = () => setNewsRetry((key) => key + 1);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      async function loadFixtures() {
        const range = getFixtureRange("today");
        try {
          const live = await goalApi.listFootballFixtures({
            limit: 5,
            liveOnly: true,
            order: "asc",
          });
          const page = live.data.length
            ? live
            : await goalApi.listFootballFixtures({
                ...range,
                limit: 5,
                order: "asc",
                status: "upcoming",
              });
          const schedule = page.data.length
            ? page
            : await goalApi.listFootballFixtures({
                ...range,
                limit: 5,
                order: "desc",
              });
          if (active) {
            setFixtures(schedule.data);
            setWarning(feedWarning(schedule.feed ?? live.feed, live.data.length > 0));
            setFixtureError(false);
          }
        } catch {
          if (active) setFixtureError(true);
        } finally {
          if (active) {
            setLoading(false);
            timer = setTimeout(loadFixtures, 30_000);
          }
        }
      }
      void loadFixtures();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [retryKey]),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      async function loadNews() {
        const params = { language: "th", limit: 3 } as const;
        const trending = await goalApi.listTrendingFootballNews(params).catch(() => null);
        if (!active) return;
        const unavailable =
          !trending ||
          (!trending.data.length &&
            (trending.feedStatus === "unavailable" || trending.feedStatus === "stale"));
        const latest = unavailable ? await goalApi.listFootballNews(params) : null;
        if (!active) return;
        if (latest?.data.length) {
          setNewsFeed({ page: latest, tab: "latest" });
        } else if (trending) {
          setNewsFeed({ page: trending, tab: "trending" });
        } else {
          setNewsError(true);
          return;
        }
        setNewsError(false);
      }
      void loadNews()
        .catch(() => active && setNewsError(true))
        .finally(() => active && setNewsLoading(false));
      return () => {
        active = false;
      };
    }, [newsRetry]),
  );

  const news = newsFeed?.page.data ?? [];
  const newsTab = newsFeed?.tab ?? "trending";
  const status = newsFeed?.page.feedStatus;
  const newsNotice =
    newsTab === "latest"
      ? status === "current"
        ? "ข่าวมาแรงไม่พร้อมให้บริการชั่วคราว กำลังแสดงข่าวล่าสุด"
        : "ข่าวมาแรงไม่พร้อมให้บริการชั่วคราว กำลังแสดงข่าวที่บันทึกไว้"
      : newsWarning(status, news.length > 0, "trending");
  const saved =
    news.length > 0 &&
    (newsError || (newsTab === "latest" ? status !== "current" : Boolean(newsNotice)));
  const live = fixtures.some((fixture) => fixture.isLive);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <StatusBar style="light" />
      <ScrollView contentContainerClassName="px-5 pb-12 pt-4">
        <View className="flex-row items-center justify-between border-b border-border pb-4">
          <Text className="font-headline text-3xl text-foreground">GOAL</Text>
          <Link className="font-label text-xs text-primary" href="/account">
            ACCOUNT
          </Link>
        </View>

        <Text className="mt-8 font-label text-xs tracking-[3px] text-accent">
          FOOTBALL INTELLIGENCE, LIVE
        </Text>
        <Text className="mt-2 font-headline-thai text-5xl leading-[60px] text-foreground">
          ฟุตบอลวันนี้{"\n"}
          <Text className="text-primary">พร้อมบริบทจาก AI</Text>
        </Text>
        <Text className="mt-3 font-body-thai leading-7 text-muted">
          ติดตามผลสด โปรแกรมการแข่งขัน ข่าว และบทวิเคราะห์ฟุตบอล
        </Text>

        <View className="mt-6 flex-row flex-wrap gap-2">
          {(
            [
              ["/live", "LIVE"],
              ["/fixtures", "FIXTURES"],
              ["/news", "NEWS"],
              ["/compare", "COMPARE"],
              ["/explore", "EXPLORE"],
              ["/community", "COMMUNITY"],
            ] as const
          ).map(([href, label]) => (
            <Link asChild href={href} key={href}>
              <Pressable className="border border-border bg-surface px-4 py-2">
                <Text className="font-label text-xs text-foreground">{label}</Text>
              </Pressable>
            </Link>
          ))}
        </View>

        {loading ? (
          <ActivityIndicator className="mt-16" color="#FFD700" />
        ) : fixtureError && newsError && !fixtures.length && !news.length ? (
          <View className="mt-8 border border-primary/50 bg-surface p-6">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              โหลดข้อมูลฟุตบอลไม่ได้
            </Text>
            <Pressable
              className="mx-auto mt-4 bg-primary px-6 py-3"
              onPress={() => {
                retry();
                retryNews();
              }}
            >
              <Text className="font-label text-black">ลองใหม่</Text>
            </Pressable>
            <LatestResultsButton />
          </View>
        ) : (
          <>
            <View className="mt-10 flex-row items-center justify-between border-b border-border pb-3">
              <Text className="font-headline text-3xl text-foreground">
                {live ? "LIVE NOW" : "TODAY"}
              </Text>
              <Link className="font-label text-xs text-primary" href={live ? "/live" : "/fixtures"}>
                VIEW ALL
              </Link>
            </View>
            <View className="mt-4 gap-3">
              {fixtureError && (
                <Pressable onPress={retry}>
                  <Text className="font-body-thai text-primary">โหลดผลฟุตบอลไม่ได้ · ลองใหม่</Text>
                </Pressable>
              )}
              {warning && <Text className="font-body-thai text-primary">{warning}</Text>}
              {fixtures.length === 0 && !fixtureError && !warning ? (
                <Text className="border border-border bg-surface p-5 text-center font-body-thai text-muted">
                  ยังไม่มีการแข่งขันวันนี้
                </Text>
              ) : (
                fixtures.map((fixture) => {
                  const { away, home } = fixtureTeams(fixture);
                  return (
                    <Link asChild href={`/match/${fixture.id}`} key={fixture.id}>
                      <Pressable className="border border-border bg-surface p-5">
                        <View className="flex-row items-center justify-between gap-3">
                          <Text className="font-label text-xs text-muted">
                            {fixture.league.name}
                          </Text>
                          <Text
                            className={
                              fixture.isLive
                                ? "font-label text-xs text-primary"
                                : "font-label text-xs text-muted"
                            }
                          >
                            {fixtureLabel(fixture) ??
                              new Date(fixture.startsAt).toLocaleTimeString("th-TH", {
                                hour: "2-digit",
                                timeZone: defaultTimeZone,
                                minute: "2-digit",
                              })}
                          </Text>
                        </View>
                        <View className="mt-3 flex-row items-center gap-3">
                          <Text className="flex-1 text-right font-body-thai text-foreground">
                            {home}
                          </Text>
                          <Text className="font-headline text-2xl text-primary">
                            {fixture.homeScore ?? "–"} : {fixture.awayScore ?? "–"}
                          </Text>
                          <Text className="flex-1 font-body-thai text-foreground">{away}</Text>
                        </View>
                      </Pressable>
                    </Link>
                  );
                })
              )}
              {fixtures.length === 0 && <LatestResultsButton />}
            </View>

            <View className="mt-10 flex-row items-center justify-between border-b border-border pb-3">
              <Text className="font-headline text-3xl text-foreground">
                {saved ? "SAVED NEWS" : newsTab === "latest" ? "LATEST NEWS" : "TRENDING NEWS"}
              </Text>
              <Link
                className="font-label text-xs text-primary"
                href={{ pathname: "/news", params: { tab: newsTab, language: "th" } }}
              >
                VIEW ALL
              </Link>
            </View>
            <View className="mt-4 gap-3">
              {newsError && (
                <Pressable accessibilityRole="button" onPress={retryNews}>
                  <Text className="font-body-thai text-primary">โหลดข่าวไม่ได้ · ลองใหม่</Text>
                </Pressable>
              )}
              {newsNotice && !newsError && (
                <Pressable accessibilityRole="button" onPress={retryNews}>
                  <Text className="font-body-thai text-primary">{newsNotice} · ลองใหม่</Text>
                </Pressable>
              )}
              {newsLoading ? (
                <ActivityIndicator color="#FFD700" />
              ) : news.length === 0 && !newsError && !newsNotice ? (
                <Text className="border border-border bg-surface p-5 text-center font-body-thai text-muted">
                  ยังไม่มีข่าวล่าสุด
                </Text>
              ) : (
                news.map((article) => (
                  <Link
                    className="border border-border bg-surface p-5"
                    href={{ pathname: "/news", params: { articleId: article.id } }}
                    key={article.id}
                  >
                    <Text className="font-label text-xs text-accent">
                      {article.category.toUpperCase()} ·{" "}
                      {new Date(article.discoveredAt).toLocaleDateString("th-TH", {
                        timeZone: defaultTimeZone,
                        dateStyle: "medium",
                      })}
                    </Text>
                    <Text className="mt-2 font-headline-thai text-2xl leading-8 text-foreground">
                      {article.headline}
                    </Text>
                    <Text
                      className="mt-2 font-body-thai text-sm leading-6 text-muted"
                      numberOfLines={2}
                    >
                      {article.summary}
                    </Text>
                  </Link>
                ))
              )}
            </View>
          </>
        )}

        <LegalLinks />
      </ScrollView>
    </SafeAreaView>
  );
}
