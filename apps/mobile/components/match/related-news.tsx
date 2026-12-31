import { semanticColors } from "@goal-app/design-tokens";
import type { RelatedNewsResponse } from "@goal-app/api-client";
import type { NewsLanguage } from "@goal-app/contracts";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { NewsLanguagePicker } from "@/components/news-language-picker";
import { useAuth } from "@/lib/auth/auth-context";
import { goalApi } from "@/lib/api";
import { MobileNewsCard } from "@/lib/news-card";
import { newsWarning } from "@/lib/news-status";
import { isUuid } from "@/lib/route-ids";

export function RelatedNews({
  fixtureId,
  initialLanguage = "th",
}: {
  fixtureId: number;
  initialLanguage?: NewsLanguage;
}) {
  const { tab, newsLanguage } = useLocalSearchParams();
  const language = newsLanguage === "en" || newsLanguage === "th" ? newsLanguage : initialLanguage;
  return (
    <View className="mt-4">
      <Text className="font-label text-xs tracking-[2px] text-accent">MATCH BRIEFING</Text>
      <Text className="mb-3 mt-1 font-headline-thai text-3xl text-foreground">
        {language === "en" ? "Related news" : "ข่าวที่เกี่ยวข้อง"}
      </Text>
      <NewsLanguagePicker
        language={language}
        onChange={(next) => {
          router.setParams({
            newsLanguage: next,
            ...(tab == null && { tab: newsLanguage == null ? "overview" : "news" }),
          });
        }}
      />
      <RelatedStories key={fixtureId + language} fixtureId={fixtureId} language={language} />
    </View>
  );
}

function RelatedStories({ fixtureId, language }: { fixtureId: number; language: NewsLanguage }) {
  const origin = useLocalSearchParams();
  const { session } = useAuth();
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<RelatedNewsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const en = language === "en";
  useEffect(() => {
    let active = true;
    void goalApi
      .listMatchRelatedNews(fixtureId, { language, limit: 4 })
      .then((result) => {
        if (active) setPage(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [fixtureId, language, retry]);

  const notice = newsWarning(page?.feedStatus, Boolean(page?.data.length), "related", language);
  return (
    <View className="mt-3 gap-4">
      {notice && <Text className="font-body-thai text-primary">{notice}</Text>}
      {failed || (notice && !page?.data.length) ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setPage(null);
            setFailed(false);
            setRetry((n) => n + 1);
          }}
        >
          <Text className="font-body-thai text-primary">
            {failed
              ? en
                ? "Could not load related news · Retry"
                : "โหลดข่าวไม่ได้ · ลองใหม่"
              : en
                ? "Retry"
                : "ลองใหม่"}
          </Text>
        </Pressable>
      ) : !page ? (
        <ActivityIndicator color={semanticColors.primary} />
      ) : page.data.length === 0 ? (
        <Text className="rounded-lg border border-border bg-surface p-6 font-body-thai text-muted">
          {en ? "No stories linked to this match yet." : "ยังไม่มีข่าวที่เชื่อมกับแมตช์นี้"}
        </Text>
      ) : (
        page.data.map((article) => (
          <MobileNewsCard
            signedIn={Boolean(session)}
            article={article}
            key={article.id}
            onOpen={() =>
              router.push({
                pathname: "/news",
                params: {
                  articleId: article.id,
                  language: article.language,
                  fixtureId: String(fixtureId),
                  ...(origin.language === "en" && { matchLanguage: "en" }),
                  ...((origin.tab === "ai" ||
                    origin.tab === "stats" ||
                    origin.tab === "lineups") && { matchTab: origin.tab }),
                  ...(origin.tab === "ai" &&
                    isUuid(origin.analysisId) && { analysisId: origin.analysisId }),
                },
              })
            }
          />
        ))
      )}
    </View>
  );
}
