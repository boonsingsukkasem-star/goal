import { authHref } from "@/lib/football-links";
import { semanticColors } from "@goal-app/design-tokens";
import type { ListFootballNewsCategory, ListFootballNewsParams } from "@goal-app/api-client";
import { Link, router, useIsFocused, useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { ScoreShell } from "@/components/score-shell";

import { NewsLanguagePicker } from "@/components/news-language-picker";
import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { footballRouteId, isArticleId } from "@/lib/route-ids";
import { newsWarning } from "@/lib/news-status";
import { MobileNewsCard } from "@/lib/news-card";

import type { NewsLanguage, PersonalizedNewsResponse } from "@goal-app/contracts";

type Mode = "latest" | "trending" | "personalized";

type NewsItem = PersonalizedNewsResponse["data"][number];
const categories = [
  ["all", "ทุกหมวด", "All"],
  ["breaking", "ข่าวด่วน", "Breaking"],
  ["transfer", "ซื้อขาย", "Transfers"],
  ["match", "ผลแข่ง", "Matches"],
  ["injury", "บาดเจ็บ", "Injuries"],
  ["lineup", "รายชื่อ", "Lineups"],
  ["interview", "สัมภาษณ์", "Interviews"],
  ["general", "ทั่วไป", "General"],
] as const;

function feedFilters(params: Record<string, unknown>) {
  // Web uses a single mode. Native links use tab and the optional Latest category.
  const requested = params.mode ?? params.tab;
  const mode: Mode =
    requested === "trending" || requested === "personalized" ? requested : "latest";
  const category =
    mode === "latest"
      ? (categories.find(([value]) => value === (params.mode ?? params.category))?.[0] ?? "all")
      : "all";
  return { mode, category };
}

export default function NewsScreen() {
  const params = useLocalSearchParams<{
    articleId?: string;
    language?: string;
    fixtureId?: string;
  }>();
  const { articleId, language } = params;
  const { mode, category } = feedFilters(params);
  const { session } = useAuth();
  const selectedLanguage = language === "en" ? "en" : "th";
  const owner = mode === "personalized" && !articleId ? session?.user.id : undefined;
  return (
    <NewsFeed
      key={JSON.stringify([articleId, mode, selectedLanguage, category, owner])}
      articleId={articleId}
      fixtureId={articleId ? footballRouteId(params.fixtureId) : null}
      mode={mode}
      language={selectedLanguage}
      category={category}
    />
  );
}

function NewsFeed({
  articleId,
  fixtureId,
  mode: originTab,
  language,
  category,
}: {
  articleId?: string;
  fixtureId: number | null;
  mode: Mode;
  language: NewsLanguage;
  category: ListFootballNewsCategory | "all";
}) {
  const navigation = useNavigation();
  const mode = articleId ? "latest" : originTab;
  const { session, loading: authLoading } = useAuth();
  const focused = useIsFocused();
  const activePersonalized = mode !== "personalized" || focused;
  const [items, setItems] = useState<NewsItem[]>([]);
  const [translationId, setTranslationId] = useState<string>();
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [feedStatus, setFeedStatus] = useState<"current" | "stale" | "unavailable">();
  const [error, setError] = useState(false);
  const displayLanguage = articleId ? (items[0]?.article.language ?? language) : language;
  const en = displayLanguage === "en";
  const notice = newsWarning(feedStatus, items.length > 0, mode, displayLanguage);
  const userId = mode === "personalized" ? session?.user.id : undefined;
  const reset = () => {
    setFeedStatus(undefined);
    setCursor(undefined);
    setNextCursor(null);
    setItems([]);
    setLoading(true);
    setRetry((key) => key + 1);
  };

  function selectTab(tab: Mode) {
    if (tab === mode && !articleId && category === "all") {
      reset();
      return;
    }
    router.setParams({
      tab,
      fixtureId: undefined,
      mode: undefined,
      articleId: undefined,
      language: displayLanguage,
      category: undefined,
    });
  }

  function returnToFeed() {
    // A pushed local story sits above its feed. Keep its paging and scroll
    // position intact. External links and Home cards have no such screen.
    const state = navigation.getState();
    const previous = state?.routes[state.index - 1];
    const params: Record<string, unknown> = { ...previous?.params };
    if (fixtureId) {
      if (
        previous?.name === "match/[fixtureId]" &&
        footballRouteId(params.fixtureId) === fixtureId
      ) {
        router.back();
      } else {
        router.replace({
          pathname: "/match/[fixtureId]",
          params: { fixtureId: String(fixtureId), newsLanguage: displayLanguage, tab: "news" },
        });
      }
      return;
    }
    const filters = feedFilters(params);
    if (
      previous?.name === "news" &&
      !params.articleId &&
      filters.mode === originTab &&
      filters.category === category &&
      (params.language === "en" ? "en" : "th") === displayLanguage
    ) {
      router.back();
      return;
    }
    router.setParams({
      tab: originTab,
      mode: undefined,
      articleId: undefined,
      language: displayLanguage,
      category: category === "all" ? undefined : category,
    });
  }

  useEffect(() => {
    if (!activePersonalized) return;
    let active = true;
    setLoading(true);
    setError(false);
    async function load() {
      if (articleId && !isArticleId(articleId)) return [];
      if (mode === "personalized") {
        if (!userId) return [];
        const personalized = await goalApi.listMyFootballNews({ language, limit: 20 });
        if (active) setFeedStatus(personalized.feedStatus);
        return personalized.data;
      }
      const params: ListFootballNewsParams = articleId
        ? { articleId, limit: 1 }
        : {
            cursor,
            language,
            limit: 20,
            category: category === "all" ? undefined : category,
          };
      const page =
        mode === "trending"
          ? await goalApi.listTrendingFootballNews({ language, limit: 10 })
          : await goalApi.listFootballNews(params);
      if (active && !cursor) setFeedStatus(page.feedStatus);
      if (active && articleId) setTranslationId(page.translationId);
      if (active) setNextCursor(mode === "latest" && !articleId ? page.nextCursor : null);
      return page.data.map((article) => ({ article, reasons: [] }));
    }
    void load()
      .then((data) => {
        if (active) setItems((previous) => (cursor ? [...previous, ...data] : data));
      })
      .catch(() => active && setError(true))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [activePersonalized, articleId, category, cursor, language, mode, retry, userId]);

  return (
    <ScoreShell active="/news" en={en}>
      <ScrollView contentContainerClassName="px-4 pb-10 pt-5">
        <Text className="font-label text-xs tracking-[2px] text-primary">AI-CURATED NEWS</Text>
        <Text
          accessibilityRole="header"
          className={
            en
              ? "mt-2 font-headline text-4xl text-foreground"
              : "mt-2 font-headline-thai text-4xl text-foreground"
          }
        >
          {en ? "Football news" : "ข่าวฟุตบอล"}
        </Text>
        <View className="mt-5 flex-row gap-1">
          {(
            [
              ["latest", en ? "Latest" : "ล่าสุด"],
              ["trending", en ? "Trending" : "มาแรง"],
              ["personalized", en ? "For you" : "สำหรับคุณ"],
            ] as const
          ).map(([value, label]) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: originTab === value }}
              className={
                originTab === value
                  ? "min-h-12 flex-1 items-center justify-center bg-primary px-1 py-2"
                  : "min-h-12 flex-1 items-center justify-center border border-border bg-surface px-1 py-2"
              }
              key={value}
              onPress={() => selectTab(value)}
            >
              <Text
                className={
                  originTab === value
                    ? "font-label text-primary-foreground"
                    : "font-label text-muted"
                }
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>

        {articleId ? (
          <View className="mt-4 flex-row flex-wrap items-center justify-between gap-3">
            <Pressable accessibilityRole="button" className="p-2" onPress={returnToFeed}>
              <Text className="font-body-thai text-primary">
                {fixtureId
                  ? en
                    ? "← Related news"
                    : "← ข่าวที่เกี่ยวข้อง"
                  : en
                    ? "← All news"
                    : "← ดูข่าวทั้งหมด"}
              </Text>
            </Pressable>
            {items.length > 0 && translationId && (
              <NewsLanguagePicker
                language={displayLanguage}
                onChange={(value) => {
                  if (value !== displayLanguage)
                    router.setParams({ articleId: translationId, language: value });
                }}
              />
            )}
          </View>
        ) : (
          <View className="mt-4 gap-3">
            <NewsLanguagePicker
              language={language}
              onChange={(value) => {
                if (value !== language) router.setParams({ language: value });
              }}
            />
            {mode === "latest" && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {categories.map(([value, label, englishLabel]) => (
                  <Pressable
                    key={value}
                    className="mr-3 py-2"
                    accessibilityRole="button"
                    accessibilityState={{ selected: category === value }}
                    onPress={() => {
                      if (value === category) reset();
                      else router.setParams({ mode: undefined, tab: "latest", category: value });
                    }}
                  >
                    <Text
                      className={
                        category === value
                          ? "font-body-thai text-primary"
                          : "font-body-thai text-muted"
                      }
                    >
                      {en ? englishLabel : label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </View>
        )}
        {notice && <Text className="mt-4 font-body-thai text-primary">{notice}</Text>}
        {(loading && !cursor) || (mode === "personalized" && authLoading) ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : error && !cursor ? (
          <View className="mt-8 rounded-lg border border-primary/30 bg-surface p-7">
            <Text className="text-center font-body-thai text-foreground">
              {en ? "Could not load news." : "โหลดข่าวไม่ได้ชั่วคราว"}
            </Text>
            <Pressable
              className="mx-auto mt-4 bg-primary px-5 py-3"
              onPress={() => setRetry((key) => key + 1)}
            >
              <Text className="font-label text-primary-foreground">{en ? "Retry" : "ลองใหม่"}</Text>
            </Pressable>
          </View>
        ) : mode === "personalized" && !session ? (
          <View className="mt-6 rounded-lg border border-accent/30 bg-surface p-7">
            <Text className="font-headline-thai text-3xl text-foreground">
              {en ? "News about your teams" : "ข่าวที่ตรงกับทีมของคุณ"}
            </Text>
            <Text className="mt-2 font-body-thai leading-6 text-muted">
              {en
                ? "Sign in and add favorites to personalize your feed."
                : "เข้าสู่ระบบและเพิ่มรายการโปรดเพื่อจัดอันดับข่าวให้คุณ"}
            </Text>
            <Link asChild href={authHref(en)}>
              <Pressable className="mt-4 items-center bg-primary px-5 py-3">
                <Text className="font-label text-primary-foreground">
                  {en ? "Sign in" : "เข้าสู่ระบบ"}
                </Text>
              </Pressable>
            </Link>
          </View>
        ) : !items.length && notice ? (
          <Pressable className="mt-3" onPress={reset}>
            <Text className="font-body-thai text-primary">{en ? "Retry" : "ลองใหม่"}</Text>
          </Pressable>
        ) : items.length === 0 ? (
          <Text className="mt-10 rounded-lg border border-border bg-surface p-7 text-center font-body-thai text-muted">
            {articleId
              ? en
                ? "This story is unavailable."
                : "ไม่พบข่าวนี้"
              : en
                ? "No stories to show yet."
                : "ยังไม่มีข่าวในหมวดนี้"}
          </Text>
        ) : (
          <View className="mt-6 gap-4">
            {items.map(({ article, reasons }) => (
              <MobileNewsCard
                article={article}
                key={article.id}
                onOpen={
                  articleId
                    ? undefined
                    : () =>
                        router.push({
                          pathname: "/news",
                          params: {
                            articleId: article.id,
                            language: article.language,
                            tab: mode,
                            ...(category !== "all" ? { category } : {}),
                          },
                        })
                }
                reasons={reasons}
                signedIn={Boolean(session)}
              />
            ))}
          </View>
        )}

        {mode === "latest" && nextCursor && (
          <Pressable
            className="mx-auto mt-7 border border-primary px-6 py-3"
            disabled={loading}
            onPress={() => {
              setCursor(nextCursor);
              setRetry((key) => key + 1);
            }}
          >
            <Text className="font-label text-primary">
              {loading
                ? en
                  ? "Loading…"
                  : "กำลังโหลด…"
                : error
                  ? en
                    ? "Could not load more · Retry"
                    : "โหลดไม่สำเร็จ · ลองใหม่"
                  : en
                    ? "Load more"
                    : "โหลดเพิ่มเติม"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </ScoreShell>
  );
}
