import { newsArticleSchema, newsCategorySchema } from "@goal-app/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { NewsCard } from "@/components/news/news-card";
import { newsHref, newsMode, relatedHref, storyHref } from "@/components/news/news-links";
import { ReloadNews } from "@/components/news/reload-news";
import { StatePanel } from "@/components/shared/state-panel";
import { Button } from "@/components/ui/button";
import { goalApi } from "@/lib/api";
import { matchAnalysisId, matchTab, type MatchView } from "../match/match-ai-link";

import { getNewsPageData } from "./news-data";
import { NewsFeed } from "./news-feed";

export const metadata: Metadata = {
  description: "ข่าวฟุตบอลล่าสุด ข่าวมาแรง และข่าวสำหรับทีมที่คุณติดตาม พร้อมสรุปจาก AI",
  title: "ข่าวฟุตบอล",
};

export default async function NewsPage({
  searchParams,
}: {
  searchParams: Promise<{
    articleId?: string | string[];
    language?: string | string[];
    mode?: string | string[];
    tab?: string | string[];
    category?: string | string[];
    fixtureId?: string | string[];
    matchTab?: string | string[];
    matchLanguage?: string | string[];
    analysisId?: string | string[];
  }>;
}) {
  await connection();
  const params = await searchParams;
  const language = params.language === "en" ? "en" : "th";
  // Mobile links split the feed tab and the optional Latest category.
  const mobileCategory = newsCategorySchema.safeParse(params.category);
  const mobileMode =
    params.tab === "trending" || params.tab === "personalized"
      ? params.tab
      : mobileCategory.success
        ? mobileCategory.data
        : params.tab === "latest" || params.category === "all"
          ? "latest"
          : undefined;
  const mode = newsMode(params.mode ?? mobileMode);
  if (params.articleId !== undefined) {
    const articleId = newsArticleSchema.shape.id.safeParse(params.articleId);
    const result = articleId.success
      ? await goalApi()
          .listFootballNews({ articleId: articleId.data, limit: 1 })
          .catch(() => null)
      : { data: [], translationId: undefined };
    const article = result?.data[0];
    const storyLanguage = article?.language ?? language;
    const english = storyLanguage === "en";
    const fixtureId =
      typeof params.fixtureId === "string" && /^[1-9]\d{0,15}$/.test(params.fixtureId)
        ? Number(params.fixtureId)
        : null;
    const fromMatch = fixtureId && Number.isSafeInteger(fixtureId);
    const view: MatchView = {
      tab: matchTab(params.matchTab),
      language: params.matchLanguage === "en" ? "en" : "th",
      analysisId: matchAnalysisId(params.analysisId),
    };
    const translationId = result?.translationId;
    const alternate = english ? "th" : "en";
    return (
      <main className="mx-auto min-h-screen w-full max-w-3xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button asChild variant="link">
            <Link
              href={
                fromMatch
                  ? relatedHref(fixtureId, storyLanguage, view)
                  : newsHref(storyLanguage, mode)
              }
            >
              ←{" "}
              {fromMatch
                ? english
                  ? "Related news"
                  : "ข่าวที่เกี่ยวข้อง"
                : english
                  ? "All news"
                  : "ข่าวทั้งหมด"}
            </Link>
          </Button>
          {article && translationId && (
            <Button asChild size="sm" variant="outline">
              <Link
                href={storyHref(
                  { id: translationId, language: alternate },
                  mode,
                  fromMatch ? fixtureId : undefined,
                  view,
                )}
                hrefLang={alternate}
                lang={alternate}
                prefetch={false}
              >
                {english ? "อ่านภาษาไทย" : "Read in English"}
              </Link>
            </Button>
          )}
        </div>
        {article ? (
          <NewsCard article={article} expanded />
        ) : (
          <StatePanel
            title={
              result
                ? english
                  ? "This story has expired or is no longer available"
                  : "ข่าวนี้หมดอายุหรือไม่พร้อมเผยแพร่แล้ว"
                : english
                  ? "Could not load this story"
                  : "โหลดข่าวไม่สำเร็จ"
            }
            action={!result ? <ReloadNews label={english ? "Retry" : "ลองใหม่"} /> : null}
          />
        )}
      </main>
    );
  }
  const category =
    mode === "personalized" || mode === "latest" || mode === "trending" ? undefined : mode;
  const data = await getNewsPageData(language, category);

  return (
    <NewsFeed
      key={`${language}-${mode}`}
      language={language}
      initialMode={mode}
      initialCategoryPage={data.categoryPage}
      aiContext={data.aiContext}
      initialError={data.initialError}
      feedStatus={data.feedStatus}
      initialTrendingError={data.trendingError}
      initialTrendingStatus={data.trendingStatus}
      initialLatest={data.latest}
      initialNextCursor={data.nextCursor}
      initialTrending={data.trending}
    />
  );
}
