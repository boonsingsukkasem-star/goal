"use client";

import type { RelatedNewsResponse } from "@goal-app/api-client";
import type { NewsLanguage } from "@goal-app/contracts";
import Link from "next/link";

import { useCommunityUser } from "@/components/community/use-community-user";
import { NewsCard } from "@/components/news/news-card";
import { newsHref, relatedHref } from "@/components/news/news-links";
import { ReloadNews } from "@/components/news/reload-news";
import { SectionHeading } from "@/components/shared/section-heading";
import { StatePanel } from "@/components/shared/state-panel";
import { Button } from "@/components/ui/button";
import { useMatchView } from "./match-view";

export function RelatedNews({
  fixtureId,
  language,
  result,
}: {
  fixtureId: number;
  language: NewsLanguage;
  result: RelatedNewsResponse | null;
}) {
  const view = useMatchView();
  const owner = useCommunityUser();
  const english = language === "en";
  const unavailable = result?.feedStatus === "unavailable";
  const failed = !result || unavailable;
  return (
    <section className="mt-5 scroll-mt-24" id="related-news" lang={language}>
      <p className="font-label text-xs tracking-wider text-accent uppercase">Match briefing</p>
      <SectionHeading
        action={
          <Button asChild className="h-auto p-0 font-label text-sm" variant="link">
            <Link href={newsHref(language)}>{english ? "All news" : "ดูข่าวทั้งหมด"} →</Link>
          </Button>
        }
      >
        {english ? "Related news" : "ข่าวที่เกี่ยวข้อง"}
      </SectionHeading>
      <nav aria-label={english ? "News language" : "ภาษาข่าว"} className="mt-4 flex gap-1">
        {(["th", "en"] as const).map((code) => (
          <Button asChild key={code} size="sm" variant={language === code ? "default" : "outline"}>
            <Link
              href={relatedHref(fixtureId, code, view)}
              aria-current={language === code ? "page" : undefined}
              prefetch={false}
              scroll={false}
            >
              {code === "en" ? "English" : "ไทย"}
            </Link>
          </Button>
        ))}
      </nav>
      {result?.feedStatus === "stale" ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm" role="status">
          {english ? "News updates are delayed" : "ข่าวใหม่อัปเดตล่าช้า"}
          <ReloadNews label={english ? "Refresh" : "โหลดใหม่"} />
        </div>
      ) : null}
      {!result || result.data.length === 0 ? (
        <StatePanel
          className="mt-4 min-h-28"
          title={
            !result
              ? english
                ? "Could not load related news"
                : "โหลดข่าวที่เกี่ยวข้องไม่สำเร็จ"
              : unavailable
                ? english
                  ? "News updates are temporarily unavailable"
                  : "ระบบอัปเดตข่าวไม่พร้อมใช้งานชั่วคราว"
                : english
                  ? "No related news for this match yet"
                  : "ยังไม่มีข่าวที่เชื่อมกับแมตช์นี้"
          }
          action={failed ? <ReloadNews label={english ? "Retry" : "ลองใหม่"} /> : null}
        />
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {result.data.slice(0, 4).map((article) => (
            <NewsCard
              owner={owner}
              article={article}
              fixtureId={fixtureId}
              matchView={view}
              key={article.id}
            />
          ))}
        </div>
      )}
    </section>
  );
}
