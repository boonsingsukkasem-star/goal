import type { ListFootballNewsCategory, ListFootballNewsParams } from "@goal-app/api-client";
import { Link, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { newsWarning } from "@/lib/news-status";
import { MobileNewsCard } from "@/lib/news-card";

import type { NewsArticle } from "@goal-app/contracts";

type Mode = "latest" | "trending" | "personalized";

type NewsItem = { article: NewsArticle; reasons: string[] };
const categories = [
  ["all", "ทุกหมวด"],
  ["breaking", "ข่าวด่วน"],
  ["transfer", "ซื้อขาย"],
  ["match", "ผลแข่ง"],
  ["injury", "บาดเจ็บ"],
  ["lineup", "รายชื่อ"],
  ["interview", "สัมภาษณ์"],
  ["general", "ทั่วไป"],
] as const;

export default function NewsScreen() {
  const { articleId, tab } = useLocalSearchParams<{ articleId?: string; tab?: string }>();
  const initialMode = !articleId && tab === "trending" ? "trending" : "latest";
  return (
    <NewsFeed
      key={articleId ?? initialMode}
      initialArticleId={articleId}
      initialMode={initialMode}
    />
  );
}

function NewsFeed({
  initialArticleId,
  initialMode,
}: {
  initialArticleId?: string;
  initialMode: Mode;
}) {
  const { session, loading: authLoading } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [articleId, setArticleId] = useState(initialArticleId);
  const [language, setLanguage] = useState<"th" | "en">("th");
  const [category, setCategory] = useState<ListFootballNewsCategory | "all">("all");
  const [items, setItems] = useState<NewsItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [feedStatus, setFeedStatus] = useState<"current" | "stale" | "unavailable">();
  const [error, setError] = useState(false);
  const notice = newsWarning(feedStatus, items.length > 0, mode === "trending");
  const userId = mode === "personalized" ? session?.user.id : undefined;
  const reset = () => {
    setArticleId(undefined);
    setFeedStatus(undefined);
    setCursor(undefined);
    setNextCursor(null);
    setItems([]);
    setLoading(true);
    setRetry((key) => key + 1);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    async function load() {
      if (mode === "personalized") {
        return userId ? (await goalApi.listMyFootballNews({ language, limit: 20 })).data : [];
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
      if (active) setNextCursor(mode === "latest" && !articleId ? page.nextCursor : null);
      return page.data.map((article) => ({ article, reasons: [] as string[] }));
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
  }, [articleId, category, cursor, language, mode, retry, userId]);

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-12 pt-4">
        <Link className="font-label text-sm text-primary" href="/">
          ← GOAL
        </Link>
        <Text className="mt-7 font-label text-xs tracking-[2px] text-accent">AI-CURATED NEWS</Text>
        <Text className="mt-2 font-headline-thai text-5xl leading-[60px] text-foreground">
          ข่าวที่สำคัญ{"\n"}
          <Text className="text-primary">สำหรับคุณ</Text>
        </Text>
        <Text className="mt-3 font-body-thai leading-7 text-[#D9CFAC]">
          สรุปจากหลายแหล่ง พร้อมลิงก์ต้นฉบับที่ตรวจสอบได้
        </Text>

        <View className="mt-6 flex-row flex-wrap gap-2">
          {(
            [
              ["latest", "ล่าสุด"],
              ["trending", "มาแรง"],
              ["personalized", "สำหรับคุณ"],
            ] as const
          ).map(([value, label]) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === value }}
              className={
                mode === value
                  ? "rounded-full bg-primary px-5 py-2"
                  : "rounded-full border border-border bg-surface px-5 py-2"
              }
              key={value}
              onPress={() => {
                reset();
                setMode(value);
              }}
            >
              <Text className={mode === value ? "font-label text-black" : "font-label text-muted"}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>

        {articleId ? (
          <Pressable className="mt-4 self-start p-2" onPress={reset}>
            <Text className="font-body-thai text-primary">← ดูข่าวทั้งหมด</Text>
          </Pressable>
        ) : (
          <View className="mt-4 gap-3">
            <View className="flex-row gap-2">
              {(["th", "en"] as const).map((value) => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: value === language }}
                  className="rounded-xl border border-border px-4 py-2"
                  onPress={() => {
                    reset();
                    setLanguage(value);
                  }}
                >
                  <Text
                    className={
                      value === language ? "font-label text-primary" : "font-label text-muted"
                    }
                  >
                    {value === "th" ? "ไทย" : "English"}
                  </Text>
                </Pressable>
              ))}
            </View>
            {mode === "latest" && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {categories.map(([value, label]) => (
                  <Pressable
                    key={value}
                    className="mr-3 py-2"
                    onPress={() => {
                      reset();
                      setCategory(value);
                    }}
                  >
                    <Text
                      className={
                        category === value
                          ? "font-body-thai text-primary"
                          : "font-body-thai text-muted"
                      }
                    >
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </View>
        )}
        {notice && <Text className="mt-4 font-body-thai text-primary">{notice}</Text>}
        {(loading && !cursor) || (mode === "personalized" && authLoading) ? (
          <ActivityIndicator className="mt-16" color="#FFD700" />
        ) : error && !cursor ? (
          <View className="mt-8 rounded-[28px] border border-primary/30 bg-surface p-7">
            <Text className="text-center font-body-thai text-foreground">
              โหลดข่าวไม่ได้ชั่วคราว
            </Text>
            <Pressable
              className="mx-auto mt-4 rounded-full bg-primary px-5 py-3"
              onPress={() => setRetry((key) => key + 1)}
            >
              <Text className="font-label text-black">ลองใหม่</Text>
            </Pressable>
          </View>
        ) : mode === "personalized" && !session ? (
          <View className="mt-6 rounded-[28px] border border-accent/30 bg-surface p-7">
            <Text className="font-headline-thai text-3xl text-foreground">
              ข่าวที่ตรงกับทีมของคุณ
            </Text>
            <Text className="mt-2 font-body-thai leading-6 text-muted">
              เข้าสู่ระบบและเพิ่มรายการโปรดเพื่อจัดอันดับข่าวให้คุณ
            </Text>
            <Link asChild href="/auth">
              <Pressable className="mt-4 items-center rounded-full bg-accent px-5 py-3">
                <Text className="font-label text-black">เข้าสู่ระบบ</Text>
              </Pressable>
            </Link>
          </View>
        ) : !items.length && notice ? (
          <Pressable className="mt-3" onPress={reset}>
            <Text className="font-body-thai text-primary">ลองใหม่</Text>
          </Pressable>
        ) : items.length === 0 ? (
          <Text className="mt-10 rounded-[28px] border border-border bg-surface p-7 text-center font-body-thai text-muted">
            {articleId ? "ไม่พบข่าวนี้" : "ยังไม่มีข่าวในหมวดนี้"}
          </Text>
        ) : (
          <View className="mt-6 gap-4">
            {items.map(({ article, reasons }) => (
              <MobileNewsCard
                article={article}
                key={article.id}
                reasons={reasons}
                signedIn={Boolean(session)}
              />
            ))}
          </View>
        )}

        {mode === "latest" && nextCursor && (
          <Pressable
            className="mx-auto mt-7 rounded-full border border-primary px-6 py-3"
            disabled={loading}
            onPress={() => {
              setCursor(nextCursor);
              setRetry((key) => key + 1);
            }}
          >
            <Text className="font-label text-primary">
              {loading ? "กำลังโหลด…" : error ? "โหลดไม่สำเร็จ · ลองใหม่" : "โหลดเพิ่มเติม"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
