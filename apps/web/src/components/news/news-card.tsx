"use client";

import { leagueLabel } from "@goal-app/config";
import { memberRead, memberRequest, recordNewsEngagement } from "@goal-app/api-client";
import { isRollingNewsUrl, type NewsArticle, type NewsCategory } from "@goal-app/contracts";
import {
  Brain as BrainCircuit,
  NavArrowDown as ChevronDown,
  OpenNewWindow as ExternalLink,
} from "iconoir-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useCommunityUser } from "@/components/community/use-community-user";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import { storyHref, type NewsMode } from "./news-links";
import type { MatchView } from "@/app/match/match-ai-link";

export const NEWS_IMAGES = [
  "https://lh3.googleusercontent.com/aida-public/AB6AXuBHT1lW5scY9j-p0k7k3v4YNJ8iSMFqdQ8QwUnyDcDgvADPG55qEpVmnsUwtpc57NQ4SOULv8D-avLC_MV58g1GjL8f9BHK90SQ8TlTYkbzTW3GbvsBJl9ewUtUZ2mi1JMi_GaW2gfK2qdByuSiqzS4dPnc3bN8S5RLYa4paEj2eD8dfhzImMWwKOKvKuNCTdhQVLTpIZr6VPO_HNAoqv5avxg56mxSVBWyy_KShWA_Ks-mxhKlY4SBIA",
  "https://lh3.googleusercontent.com/aida-public/AB6AXuCniT5ZKurjRsIST62rQ5mELruzhz7ov4yl5pHwZoH76wNmT9o4fXO-q_gH1k9nwH7XndPU_tSKFCidwfzxO8jEqyi_wLvte7DJTYAPkQKPf1D42lIZAbqawT_2y_dF4ZTgjVjNNbCPnEMMNDn55j5n_Gc90UZdfAG1IZFXDZi3Zu7oyq37baE-Nu1XnlSFrL2uWEuuawQcfPnbrLjqOaJdqt2_O2IVjhNeMNO28P7wNKDKQNiAofMZ9Q",
  "https://lh3.googleusercontent.com/aida-public/AB6AXuDMO_qtEvpCo56hXEOXplu1KG3Fgg6ymy5P80M8haodhd02DRnfnFnV_cK4QYiYcAtSP8T1vUYqidCQMsE2F9_23tfqZ_Luynk8PiyyFjTkBWxZjk9F1nNtSEtk1K0isTyJCFZU_IoPcLYLmM-bpKBNWgVZ8ZkI3lgxvE43Cr9HEPQOmSno10lsDJkfatYOnCIUJvITMkdG3nzVuQGPlygrwpyXezSiBra0TgYIj_EelTDNNk7Yqvq_qQ",
] as const;

export const newsCategoryLabels: Record<NewsCategory, string> = {
  breaking: "Breaking",
  general: "Football",
  injury: "Injury Update",
  interview: "Interview",
  lineup: "Lineup",
  match: "Match Analysis",
  transfer: "Transfer",
};

export function recordNewsOpen(articleId: string, owner: string | null | undefined) {
  if (!owner) return;
  void memberRead(undefined, async (signal) =>
    recordNewsEngagement(
      articleId,
      await memberRequest(owner, configureGoalBrowserApi({ optionalAuth: true }), signal),
    ),
  ).catch(() => undefined);
}

// Record the rendered story, never a prefetched link, failed navigation or later account change.
export function OpenedStory({ article }: { article: NewsArticle }) {
  const owner = useCommunityUser();
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (owner === undefined || seen.current === article.id) return;
    seen.current = article.id;
    recordNewsOpen(article.id, owner);
  }, [article.id, owner]);
  return <NewsCard article={article} owner={owner} expanded />;
}

function formatNewsDate(value: string, language: NewsArticle["language"]) {
  return new Intl.DateTimeFormat(language === "en" ? "en-GB" : "th-TH", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Bangkok",
    year: "2-digit",
  }).format(new Date(value));
}

export function NewsCard({
  article,
  expanded = false,
  imageIndex = 1,
  reasons = [],
  owner,
  mode,
  fixtureId,
  matchView,
}: {
  article: NewsArticle;
  expanded?: boolean;
  imageIndex?: number;
  reasons?: string[];
  owner?: string | null;
  mode?: NewsMode;
  fixtureId?: number;
  matchView?: MatchView;
}) {
  const link = expanded
    ? {
        href: article.primaryUrl,
        rel: "noopener noreferrer",
        target: "_blank",
      }
    : { href: storyHref(article, mode, fixtureId, matchView) };
  const english = article.language === "en";
  return (
    <Card
      className="group flex h-full min-h-[30rem] flex-col overflow-hidden"
      lang={article.language}
    >
      <Link
        aria-label={`${english ? "Read story" : "อ่านข่าว"}: ${article.headline}`}
        className="block h-48 overflow-hidden"
        {...link}
        prefetch={false}
      >
        <div
          aria-hidden="true"
          className="h-full bg-cover bg-center transition-transform duration-500 group-hover:scale-105"
          style={{ backgroundImage: `url('${NEWS_IMAGES[imageIndex % NEWS_IMAGES.length]}')` }}
        />
      </Link>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <span className="font-label text-[0.65rem] font-bold tracking-[0.12em] text-primary uppercase">
            {newsCategoryLabels[article.category]}
          </span>
          <time
            className="shrink-0 font-label text-[0.65rem] text-muted-foreground uppercase"
            dateTime={article.discoveredAt}
          >
            {formatNewsDate(article.discoveredAt, article.language)}
          </time>
        </div>
        <h2 className="font-headline text-2xl leading-tight tracking-[0.03em] uppercase transition-colors group-hover:text-primary">
          <Link {...link} prefetch={false}>
            {article.headline}
          </Link>
        </h2>
        <p className={`text-sm leading-6 text-muted-foreground ${expanded ? "" : "line-clamp-3"}`}>
          {article.summary}
        </p>
        {expanded && isRollingNewsUrl(article.primaryUrl) && (
          <p className="text-xs leading-5 text-muted-foreground">
            {english
              ? "This link opens rolling coverage. Earlier updates may have moved."
              : "ลิงก์นี้เปิดหน้ารวมข่าวที่อัปเดตต่อเนื่อง ข่าวเดิมอาจเลื่อนลงไปแล้ว"}
          </p>
        )}
        {expanded && !!article.headlineProfiles?.length && (
          <nav
            aria-label={english ? "Football profiles" : "โปรไฟล์ฟุตบอล"}
            className="flex flex-wrap gap-2"
          >
            {article.headlineProfiles.map((profile) => (
              <Link
                key={profile.entityType + ":" + profile.entityId}
                prefetch={false}
                href={`/${profile.entityType}/${profile.entityId}`}
                className="flex min-h-11 items-center gap-2 border border-border px-3 py-2 text-sm font-semibold text-primary hover:border-primary"
              >
                <span className="text-xs font-normal text-muted-foreground">
                  {english
                    ? { team: "Team", player: "Player", league: "League" }[profile.entityType]
                    : { team: "ทีม", player: "นักเตะ", league: "ลีก" }[profile.entityType]}
                </span>
                {leagueLabel(profile)}
              </Link>
            ))}
          </nav>
        )}
        {reasons.length > 0 ? (
          <p className="font-label text-[0.65rem] leading-5 text-primary">{reasons.join(" · ")}</p>
        ) : null}

        <Collapsible
          defaultOpen={expanded}
          className="group goal-news-ai-glow mt-auto border border-white/10 bg-background/80 p-3"
        >
          <CollapsibleTrigger asChild>
            <Button
              className="h-auto w-full justify-between p-0 text-[0.65rem] tracking-[0.12em] hover:bg-transparent"
              variant="ghost"
            >
              <span className="flex items-center gap-2">
                <BrainCircuit className="size-4" /> TL;DR by AI
              </span>
              <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="data-[state=closed]:hidden" forceMount>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-6 text-foreground-warm">
              {article.summaryBullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
            <div className="mt-4 border-t border-border pt-3">
              <p className="font-label text-[0.6rem] tracking-[0.12em] text-muted-foreground uppercase">
                {article.language === "en" ? "Sources" : "แหล่งข่าว"}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {article.sources.map((source) => (
                  <Button asChild key={source.url} size="xs" variant="outline">
                    <a
                      href={source.url}
                      onClick={() => recordNewsOpen(article.id, owner)}
                      rel="noopener noreferrer"
                      target="_blank"
                      title={source.title}
                    >
                      {source.domain} <ExternalLink className="size-3" />
                    </a>
                  </Button>
                ))}
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                {article.language === "en"
                  ? "AI-generated summary. Check the original sources for details."
                  : "สรุปโดย AI จากแหล่งข่าวที่ระบุ โปรดตรวจสอบต้นฉบับก่อนตัดสินใจ"}
              </p>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}
