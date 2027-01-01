import { authHref } from "@/lib/football-links";
import { semanticColors } from "@goal-app/design-tokens";
import {
  memberRead,
  memberRequest,
  isSessionError,
  type ListFootballNewsCategory,
  type ListFootballNewsParams,
} from "@goal-app/api-client";
import { Link, router, useIsFocused, useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useState, useRef } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { ScoreShell } from "@/components/score-shell";

import { NewsLanguagePicker } from "@/components/news-language-picker";
import { goalApi } from "@/lib/api";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { useAuth } from "@/lib/auth/auth-context";
import { footballRouteId, isArticleId, isUuid } from "@/lib/route-ids";
import { newsWarning } from "@/lib/news-status";
import { MobileNewsCard, recordNewsOpen } from "@/lib/news-card";

import type { NewsLanguage, PersonalizedNewsResponse } from "@goal-app/contracts";

import { categories, feedFilters, type Mode } from "@/lib/news-filters";

type NewsItem = PersonalizedNewsResponse["data"][number];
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
  const { matchTab, matchLanguage, analysisId } = useLocalSearchParams();
  const mode = articleId ? "latest" : originTab;
  const { session, loading: authLoading } = useAuth();
  const focused = useIsFocused();
  const forYou = mode === "personalized";
  const userId = forYou ? session?.user.id : undefined;
  const [personal, setPersonal] = useState<PersonalizedNewsResponse | "failed" | "expired" | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const waiting = forYou && (authLoading || (userId && !personal));
  const page = personal && typeof personal !== "string" && personal.data.length ? personal : null;
  const showPublic = !waiting && !page;
  const expired = personal === "expired";
  const personalError =
    personal === "failed" || (!expired && personal?.feedStatus === "unavailable");
  const [publicItems, setItems] = useState<NewsItem[]>([]);
  const items = page?.data ?? publicItems;
  const opened = useRef(false);
  const displayedId = articleId ? items[0]?.article.id : undefined;
  useEffect(() => {
    if (!focused || authLoading || !displayedId || opened.current) return;
    opened.current = true;
    recordNewsOpen(displayedId, session?.user.id);
  }, [authLoading, displayedId, focused, session?.user.id]);
  const [translationId, setTranslationId] = useState<string>();
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [publicStatus, setFeedStatus] = useState<"current" | "stale" | "unavailable">();
  const [error, setError] = useState(false);
  const displayLanguage = articleId ? (items[0]?.article.language ?? language) : language;
  const en = displayLanguage === "en";
  const notice = newsWarning(
    page ? page.feedStatus : publicStatus,
    items.length > 0,
    forYou && showPublic ? "latest" : mode,
    displayLanguage,
  );
  const reset = () => {
    setPersonal(null);
    setAttempt((key) => key + 1);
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
      matchTab: undefined,
      matchLanguage: undefined,
      analysisId: undefined,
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
        const tab =
          matchTab === "ai" || matchTab === "lineups" || matchTab === "stats" ? matchTab : "news";
        router.replace({
          pathname: "/match/[fixtureId]",
          params: {
            fixtureId: String(fixtureId),
            newsLanguage: displayLanguage,
            tab,
            ...((matchLanguage === "en" || matchLanguage === "th") && { language: matchLanguage }),
            ...(tab === "ai" && isUuid(analysisId) && { analysisId }),
          },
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
    if (!userId || authLoading || !focused) return;
    const controller = new AbortController();
    void memberRead(controller.signal, async (signal) =>
      goalApi.listMyFootballNews(
        { language, limit: 20 },
        await memberRequest(userId, getSupabaseClient(), signal),
      ),
    ).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.data.length) {
          setCursor(undefined);
          setNextCursor(null);
          setItems([]);
          setFeedStatus(undefined);
        }
        setPersonal(result);
      },
      (error) => {
        if (!controller.signal.aborted) setPersonal(isSessionError(error) ? "expired" : "failed");
      },
    );
    return () => controller.abort();
  }, [attempt, authLoading, focused, language, userId]);

  useEffect(() => {
    if (!showPublic) return;
    let active = true;
    setLoading(true);
    setError(false);
    async function load() {
      if (articleId && !isArticleId(articleId)) return [];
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
      if (active) setNextCursor(mode !== "trending" && !articleId ? page.nextCursor : null);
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
  }, [articleId, category, cursor, language, mode, retry, showPublic]);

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
        {forYou && showPublic && (!session || expired) && (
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
        )}
        {forYou && showPublic && session && !expired && (
          <View className="mt-4 gap-2">
            <Text accessibilityLiveRegion="polite" className="font-body-thai text-muted">
              {personalError
                ? en
                  ? "Could not load your news"
                  : "โหลดข่าวเฉพาะคุณไม่สำเร็จ"
                : en
                  ? "No personalized stories yet"
                  : "ยังไม่มีข่าวเฉพาะคุณ"}
              {items.length > 0 && (en ? " · Showing public news" : " · กำลังแสดงข่าวทั่วไป")}
            </Text>
            {personalError && (
              <Pressable
                accessibilityRole="button"
                className="self-start border border-primary px-4 py-3"
                onPress={() => setAttempt((key) => key + 1)}
              >
                <Text className="font-body-thai text-primary">
                  {en ? "Retry recommendations" : "ลองโหลดข่าวสำหรับคุณอีกครั้ง"}
                </Text>
              </Pressable>
            )}
          </View>
        )}
        {!waiting && notice && <Text className="mt-4 font-body-thai text-primary">{notice}</Text>}
        {waiting || (showPublic && loading && !cursor) ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : showPublic && error && !cursor ? (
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
                owner={expired ? undefined : session?.user.id}
              />
            ))}
          </View>
        )}

        {showPublic && nextCursor && (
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
