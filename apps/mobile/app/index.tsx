import { semanticColors } from "@goal-app/design-tokens";
import type { NewsArticlePage } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { Link, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { LegalLinks } from "@/components/legal-links";
import { HomeFixtures } from "@/components/home-fixtures";
import { ScoreShell } from "@/components/score-shell";
import { goalApi } from "@/lib/api";
import { newsWarning } from "@/lib/news-status";

export default function HomeScreen() {
  const { language } = useLocalSearchParams<{ language?: string }>();
  const en = language === "en";
  const newsLanguage = en ? "en" : "th";
  const [loadedNews, setNewsFeed] = useState<{
    language: "en" | "th";
    page: NewsArticlePage;
    tab: "latest" | "trending";
  } | null>(null);
  const [newsError, setNewsError] = useState(false);
  const [newsLoading, setNewsLoading] = useState(true);
  const [newsRetry, setNewsRetry] = useState(0);
  const retryNews = () => setNewsRetry((key) => key + 1);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      async function loadNews() {
        const params = { language: newsLanguage, limit: 3 } as const;
        const trending = await goalApi.listTrendingFootballNews(params).catch(() => null);
        if (!active) return;
        const unavailable =
          !trending ||
          (!trending.data.length &&
            (trending.feedStatus === "unavailable" || trending.feedStatus === "stale"));
        const latest = unavailable ? await goalApi.listFootballNews(params) : null;
        if (!active) return;
        if (latest?.data.length) {
          setNewsFeed({ page: latest, tab: "latest", language: newsLanguage });
        } else if (trending) {
          setNewsFeed({ page: trending, tab: "trending", language: newsLanguage });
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
    }, [newsRetry, newsLanguage]),
  );

  const newsFeed = loadedNews?.language === newsLanguage ? loadedNews : null;
  const news = newsFeed?.page.data ?? [];
  const newsTab = newsFeed?.tab ?? "trending";
  const status = newsFeed?.page.feedStatus;
  const newsNotice =
    newsTab === "latest"
      ? en
        ? status === "current"
          ? "Trending news is temporarily unavailable. Showing latest stories."
          : "Trending news is temporarily unavailable. Showing saved stories."
        : status === "current"
          ? "ข่าวมาแรงไม่พร้อมให้บริการชั่วคราว กำลังแสดงข่าวล่าสุด"
          : "ข่าวมาแรงไม่พร้อมให้บริการชั่วคราว กำลังแสดงข่าวที่บันทึกไว้"
      : newsWarning(status, news.length > 0, "trending", newsLanguage);
  const saved =
    news.length > 0 &&
    (newsError || (newsTab === "latest" ? status !== "current" : Boolean(newsNotice)));
  return (
    <ScoreShell active="/" en={en}>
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
          {en ? "Football today" : "ฟุตบอลวันนี้"}
        </Text>
        <HomeFixtures en={en} />

        <View className="mt-6 flex-row items-center justify-between border-b border-border pb-3">
          <Text className="font-headline text-2xl text-foreground">
            {saved ? "SAVED NEWS" : newsTab === "latest" ? "LATEST NEWS" : "TRENDING NEWS"}
          </Text>
          <Link
            className="py-3 font-label text-xs text-primary"
            href={{ pathname: "/news", params: { tab: newsTab, language: newsLanguage } }}
          >
            VIEW ALL
          </Link>
        </View>
        <View className="mt-4 gap-3">
          {newsError && (
            <Pressable accessibilityRole="button" onPress={retryNews}>
              <Text className="font-body-thai text-primary">
                {en ? "Could not load news · Retry" : "โหลดข่าวไม่ได้ · ลองใหม่"}
              </Text>
            </Pressable>
          )}
          {newsNotice && !newsError && (
            <Pressable accessibilityRole="button" onPress={retryNews}>
              <Text className="font-body-thai text-primary">
                {newsNotice} · {en ? "Retry" : "ลองใหม่"}
              </Text>
            </Pressable>
          )}
          {newsLoading ? (
            <ActivityIndicator color={semanticColors.primary} />
          ) : news.length === 0 && !newsError && !newsNotice ? (
            <Text className="border border-border bg-surface p-5 text-center font-body-thai text-muted">
              {en ? "No stories to show yet." : "ยังไม่มีข่าวล่าสุด"}
            </Text>
          ) : (
            news.map((article) => (
              <Link
                asChild
                href={{
                  pathname: "/news",
                  params: { articleId: article.id, tab: newsTab, language: article.language },
                }}
                key={article.id}
              >
                <Pressable className="border border-border bg-surface p-5">
                  <Text className="font-label text-xs text-accent">
                    {article.category.toUpperCase()} ·{" "}
                    {new Date(article.discoveredAt).toLocaleDateString(en ? "en-GB" : "th-TH", {
                      timeZone: defaultTimeZone,
                      dateStyle: "medium",
                    })}
                  </Text>
                  <Text className="mt-2 font-headline-thai text-2xl text-foreground">
                    {article.headline}
                  </Text>
                  <Text
                    className="mt-2 font-body-thai text-sm leading-6 text-muted"
                    numberOfLines={2}
                  >
                    {article.summary}
                  </Text>
                </Pressable>
              </Link>
            ))
          )}
        </View>
        <LegalLinks en={en} />
      </ScrollView>
    </ScoreShell>
  );
}
