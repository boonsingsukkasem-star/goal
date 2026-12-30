import type { NewsArticle } from "@goal-app/contracts";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { useAuth } from "@/lib/auth/auth-context";
import { goalApi } from "@/lib/api";
import { MobileNewsCard } from "@/lib/news-card";

export function RelatedNews({ fixtureId }: { fixtureId: number }) {
  const { session } = useAuth();
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<"loading" | "error" | "ready">("loading");
  const [articles, setArticles] = useState<NewsArticle[]>([]);

  useEffect(() => {
    let active = true;
    setState("loading");
    void goalApi
      .listMatchRelatedNews(fixtureId, { language: "th", limit: 4 })
      .then((result) => {
        if (active) {
          setArticles(result.data);
          setState("ready");
        }
      })
      .catch(() => active && setState("error"));
    return () => {
      active = false;
    };
  }, [fixtureId, retry]);

  return (
    <View className="mt-4">
      <Text className="font-label text-xs tracking-[2px] text-accent">MATCH BRIEFING</Text>
      <Text className="mt-1 font-headline-thai text-3xl text-foreground">ข่าวที่เกี่ยวข้อง</Text>
      <View className="mt-3 gap-4">
        {state === "loading" ? (
          <ActivityIndicator color="#FFD700" />
        ) : state === "error" ? (
          <Pressable onPress={() => setRetry((n) => n + 1)}>
            <Text className="font-body-thai text-primary">โหลดข่าวไม่ได้ · ลองใหม่</Text>
          </Pressable>
        ) : articles.length === 0 ? (
          <Text className="rounded-[28px] border border-border bg-surface p-6 font-body-thai text-muted">
            ยังไม่มีข่าวที่เชื่อมกับแมตช์นี้
          </Text>
        ) : (
          articles.map((article) => (
            <MobileNewsCard signedIn={Boolean(session)} article={article} key={article.id} />
          ))
        )}
      </View>
    </View>
  );
}
