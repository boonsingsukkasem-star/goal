import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { NewsCard } from "@/components/news/news-card";
import { StatePanel } from "@/components/shared/state-panel";
import { Button } from "@/components/ui/button";
import { goalApi } from "@/lib/api";

import { getNewsPageData } from "./news-data";
import { NewsFeed } from "./news-feed";

export const metadata: Metadata = {
  description: "ข่าวฟุตบอลล่าสุด ข่าวมาแรง และข่าวสำหรับทีมที่คุณติดตาม พร้อมสรุปจาก AI",
  title: "ข่าวฟุตบอล",
};

export default async function NewsPage({
  searchParams,
}: {
  searchParams: Promise<{ articleId?: string | string[]; language?: string | string[] }>;
}) {
  await connection();
  const params = await searchParams;
  if (params.articleId !== undefined) {
    const { articleId } = params;
    const result =
      typeof articleId === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(articleId)
        ? await goalApi()
            .listFootballNews({ articleId, limit: 1 })
            .catch(() => null)
        : { data: [] };
    const article = result?.data[0];
    return (
      <main className="mx-auto min-h-screen w-full max-w-3xl space-y-6 px-4 py-8">
        <Button asChild variant="link">
          <Link href={article?.language === "en" ? "/news?language=en" : "/news"}>
            ← ข่าวทั้งหมด
          </Link>
        </Button>
        {article ? (
          <NewsCard article={article} expanded />
        ) : (
          <StatePanel
            title={result ? "ข่าวนี้หมดอายุหรือไม่พร้อมเผยแพร่แล้ว" : "โหลดข่าวไม่สำเร็จ"}
            action={
              !result ? (
                <Button asChild>
                  <Link href={{ pathname: "/news", query: { articleId } }}>ลองใหม่</Link>
                </Button>
              ) : null
            }
          />
        )}
      </main>
    );
  }
  const language = params.language === "en" ? "en" : "th";
  const data = await getNewsPageData(language);

  return (
    <NewsFeed
      key={language}
      language={language}
      aiContext={data.aiContext}
      initialError={data.initialError}
      feedStatus={data.feedStatus}
      initialTrendingError={data.trendingError}
      initialLatest={data.latest}
      initialNextCursor={data.nextCursor}
      initialTrending={data.trending}
    />
  );
}
