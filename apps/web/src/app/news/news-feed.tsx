"use client";

import {
  listFootballNews,
  listMyFootballNews,
  listTrendingFootballNews,
  type NewsArticlePage,
  type PersonalizedNewsResponse,
} from "@goal-app/api-client";
import type { NewsArticle, NewsCategory, NewsLanguage } from "@goal-app/contracts";
import { Brain as BrainCircuit, Refresh as RefreshCw, GraphUp as TrendingUp } from "iconoir-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useCommunityUser } from "@/components/community/use-community-user";
import {
  NewsCard,
  NEWS_IMAGES,
  newsCategoryLabels,
  recordNewsOpen,
} from "@/components/news/news-card";
import { StatePanel } from "@/components/shared/state-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { configureGoalBrowserApi } from "@/lib/api-browser";

import type { NewsAiContext } from "./news-data";

type PublicMode = NewsCategory | "latest" | "trending";
type Mode = PublicMode | "personalized";

type NewsFeedProps = {
  language?: NewsLanguage;
  aiContext?: NewsAiContext | null;
  initialError?: boolean;
  feedStatus?: "current" | "stale" | "unavailable";
  initialTrendingError?: boolean;
  initialLatest?: NewsArticle[];
  initialNextCursor?: string | null;
  initialTrending?: NewsArticle[];
};

const filters: ReadonlyArray<{ label: string; mode: Mode }> = [
  { label: "For You", mode: "personalized" },
  { label: "Latest", mode: "latest" },
  { label: "Trending", mode: "trending" },
  { label: "Transfers", mode: "transfer" },
  { label: "Match Analysis", mode: "match" },
  { label: "Breaking", mode: "breaking" },
  { label: "Injuries", mode: "injury" },
  { label: "Lineups", mode: "lineup" },
  { label: "Interviews", mode: "interview" },
  { label: "General", mode: "general" },
];

const reasonLabels = {
  favorite_team: "ทีมโปรด",
  favorite_player: "นักเตะโปรด",
  favorite_league: "ลีกโปรด",
  trending: "กำลังมาแรง",
};
type FeedPage = NewsArticlePage & { error?: boolean; loading?: boolean };
const emptyPage: FeedPage = { data: [], nextCursor: null };

type PersonalPage = { owner: string; data: PersonalizedNewsResponse["data"]; error: boolean };

export function visiblePersonalPage(page: PersonalPage | null, userId: string | null | undefined) {
  return userId && page?.owner === userId ? page : null;
}

export function refreshTargets(mode: Mode, signedIn: boolean): Mode[] {
  if (mode === "latest" || (mode === "personalized" && !signedIn)) return ["latest"];
  return ["latest", mode];
}

export function NewsFeed({
  language = "th",
  aiContext = null,
  initialError = false,
  feedStatus,
  initialTrendingError = false,
  initialLatest = [],
  initialNextCursor = null,
  initialTrending = [],
}: NewsFeedProps) {
  const [mode, setMode] = useState<Mode>("personalized");
  const [pages, setPages] = useState<Partial<Record<PublicMode, FeedPage>>>({
    latest: { data: initialLatest, nextCursor: initialNextCursor, error: initialError, feedStatus },
    trending: { data: initialTrending, nextCursor: null, error: initialTrendingError },
  });
  const userId = useCommunityUser();
  const signedIn = userId === undefined ? null : Boolean(userId);
  const [personalPage, setPersonalPage] = useState<PersonalPage | null>(null);
  const visible = visiblePersonalPage(personalPage, userId);
  const personalized = visible?.data ?? [];
  const personalizationError = visible?.error ?? false;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void listMyFootballNews({ language, limit: 50 }, { signal })
      .then(({ data }) => {
        if (!signal.aborted) setPersonalPage({ owner: userId, data, error: false });
      })
      .catch(() => {
        if (!signal.aborted) setPersonalPage({ owner: userId, data: [], error: true });
      });
    return () => controller.abort();
  }, [attempt, language, userId]);

  const publicMode = mode === "personalized" ? "latest" : mode;
  const page = pages[publicMode] ?? emptyPage;
  const showingPersonalized = mode === "personalized" && signedIn && personalized.length > 0;
  const items = showingPersonalized
    ? personalized.map(({ article, reasons }) => ({
        article,
        reasons: reasons.map((reason) => reasonLabels[reason]),
      }))
    : page.data.map((article) => ({ article, reasons: [] as string[] }));
  const stale = pages.latest?.feedStatus === "stale";
  const unavailable = pages.latest?.feedStatus === "unavailable";
  const lastUpdate = pages.latest?.data[0]?.discoveredAt;
  const featured = items[0];
  const feedItems = items.slice(1);

  async function loadPage(target: PublicMode, cursor?: string) {
    const previous = pages[target] ?? emptyPage;
    if (previous.loading) return;
    setPages((current) => ({
      ...current,
      [target]: { ...previous, loading: true, error: false },
    }));
    try {
      configureGoalBrowserApi({ optionalAuth: true });
      const result =
        target === "trending"
          ? await listTrendingFootballNews({ language, limit: 20 })
          : await listFootballNews({
              category: target === "latest" ? undefined : target,
              cursor,
              language,
              limit: 20,
            });
      setPages((current) => ({
        ...current,
        [target]: {
          data: cursor ? [...previous.data, ...result.data] : result.data,
          nextCursor: result.nextCursor,
          feedStatus: cursor ? previous.feedStatus : result.feedStatus,
        },
      }));
    } catch {
      setPages((current) => ({ ...current, [target]: { ...previous, error: true } }));
    }
  }

  function refreshVisibleNews() {
    // The unfiltered page is the source of the cross-category feed health signal.
    for (const target of refreshTargets(mode, Boolean(userId))) {
      if (target === "personalized") setAttempt((value) => value + 1);
      else void loadPage(target);
    }
  }

  const selectMode = (nextMode: Mode) => {
    setMode(nextMode);
    if (nextMode !== "personalized" && !pages[nextMode]) void loadPage(nextMode);
  };

  return (
    <main className="mx-auto grid min-h-screen w-full max-w-[1440px] grid-cols-4 gap-4 px-4 py-6 md:grid-cols-12 md:px-8 md:py-16">
      <h1 className="sr-only">ข่าวฟุตบอลและบทวิเคราะห์ AI</h1>
      <div className="col-span-4 flex min-w-0 flex-col gap-10 md:col-span-8">
        <section aria-label="ตัวกรองข่าว" className="flex flex-wrap items-center gap-3">
          <nav aria-label="ภาษาข่าว" className="flex gap-1">
            {(["th", "en"] as const).map((code) => (
              <Button
                asChild
                key={code}
                size="sm"
                variant={language === code ? "default" : "outline"}
              >
                <Link
                  aria-current={language === code ? "page" : undefined}
                  href={code === "th" ? "/news" : "/news?language=en"}
                >
                  {code === "th" ? "ไทย" : "English"}
                </Link>
              </Button>
            ))}
          </nav>
          <ToggleGroup
            aria-label="ตัวกรองข่าว"
            className="max-w-full flex-wrap"
            onValueChange={(value) => value && selectMode(value as Mode)}
            type="single"
            value={mode}
            variant="outline"
          >
            {filters.map((filter) => (
              <ToggleGroupItem key={filter.mode} value={filter.mode}>
                {filter.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>

        {stale && lastUpdate ? (
          <div
            className="flex flex-wrap items-center gap-3 border border-border bg-surface p-4 text-sm"
            role="status"
          >
            <span>
              {language === "en"
                ? "News updates are delayed. Last story"
                : "ข่าวใหม่อัปเดตล่าช้า ข่าวล่าสุดเมื่อ"}{" "}
              <time dateTime={lastUpdate}>
                {new Intl.DateTimeFormat(language === "en" ? "en-GB" : "th-TH", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Asia/Bangkok",
                }).format(new Date(lastUpdate))}
              </time>
            </span>
            <Button
              disabled={pages.latest?.loading}
              onClick={refreshVisibleNews}
              size="sm"
              variant="outline"
            >
              {language === "en" ? "Refresh" : "โหลดใหม่"}
            </Button>
          </div>
        ) : null}

        {mode === "personalized" && signedIn === false ? (
          <p className="-mt-7 font-label text-[0.65rem] tracking-[0.08em] text-muted-foreground uppercase">
            {stale ? "กำลังแสดงข่าวย้อนหลัง" : "กำลังแสดงข่าวล่าสุด"} ·{" "}
            <Link className="text-primary hover:underline" href="/login?next=/news">
              เข้าสู่ระบบ
            </Link>{" "}
            เพื่อปรับ feed ตามทีม นักเตะ และลีกโปรด
          </p>
        ) : null}

        {mode === "personalized" && personalizationError ? (
          <div
            className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground"
            role="status"
          >
            โหลดข่าวเฉพาะคุณไม่สำเร็จ กำลังแสดงข่าวล่าสุด
            <Button
              onClick={() => {
                setPersonalPage(null);
                setAttempt((value) => value + 1);
              }}
              size="sm"
              variant="outline"
            >
              ลองใหม่
            </Button>
          </div>
        ) : null}

        {page.loading && !featured ? (
          <StatePanel
            action={<Spinner className="text-primary" />}
            className="min-h-[25rem]"
            title="กำลังรวบรวมข่าว…"
          />
        ) : featured ? (
          <FeaturedStory article={featured.article} signedIn={Boolean(signedIn)} stale={stale} />
        ) : (
          <StatePanel
            action={
              page.error || unavailable ? (
                <Button onClick={refreshVisibleNews}>
                  <RefreshCw /> ลองใหม่
                </Button>
              ) : undefined
            }
            className="min-h-[25rem]"
            description={
              page.error || unavailable ? "กรุณาลองโหลดข่าวอีกครั้ง" : "ลองเลือกหมวดหรือภาษาอื่น"
            }
            title={
              page.error
                ? "โหลดข่าวไม่สำเร็จ"
                : unavailable
                  ? "ระบบอัปเดตข่าวไม่พร้อมใช้งานชั่วคราว"
                  : "ยังไม่มีข่าวในหมวดนี้"
            }
          />
        )}

        {feedItems.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {feedItems.map(({ article, reasons }, index) => (
              <NewsCard
                article={article}
                imageIndex={(index + 1) % NEWS_IMAGES.length}
                key={article.id}
                reasons={reasons}
                signedIn={Boolean(signedIn)}
              />
            ))}
          </div>
        ) : null}

        {!showingPersonalized && page.error && featured ? (
          <p className="text-center text-sm text-destructive" role="alert">
            โหลดข่าวเพิ่มเติมไม่สำเร็จ โปรดลองอีกครั้ง
          </p>
        ) : null}
        {!showingPersonalized && page.nextCursor ? (
          <Button
            className="self-center rounded-none"
            disabled={page.loading}
            onClick={() => void loadPage(publicMode, page.nextCursor ?? undefined)}
            variant="outline"
          >
            {page.loading ? "กำลังโหลด…" : "โหลดข่าวเพิ่มเติม"}
          </Button>
        ) : null}
      </div>

      <aside className="col-span-4 mt-10 flex min-w-0 flex-col gap-10 md:col-span-4 md:mt-0">
        {pages.trending?.error ? (
          <StatePanel
            title="โหลดข่าวมาแรงไม่สำเร็จ"
            action={<Button onClick={() => void loadPage("trending")}>ลองใหม่</Button>}
          />
        ) : (
          <TrendingTopics articles={pages.trending?.data ?? []} signedIn={Boolean(signedIn)} />
        )}
        <AiFeedWidget context={aiContext} />
      </aside>
    </main>
  );
}

function FeaturedStory({
  article,
  signedIn,
  stale,
}: {
  article: NewsArticle;
  signedIn: boolean;
  stale: boolean;
}) {
  return (
    <article className="group relative flex min-h-[25rem] overflow-hidden border border-border bg-surface p-5 md:min-h-[31.25rem] md:p-6">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center transition-transform duration-700 group-hover:scale-105"
        style={{ backgroundImage: `url('${NEWS_IMAGES[0]}')` }}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/75 to-transparent" />
      <div className="relative z-10 mt-auto flex w-full max-w-3xl flex-col items-start gap-3">
        <div className="flex flex-wrap gap-2">
          {article.isBreaking && !stale ? <Badge variant="destructive">● Breaking</Badge> : null}
          <time className="text-sm" dateTime={article.discoveredAt}>
            {new Intl.DateTimeFormat(article.language === "en" ? "en-GB" : "th-TH", {
              dateStyle: "medium",
              timeZone: "Asia/Bangkok",
            }).format(new Date(article.discoveredAt))}
          </time>
          <Badge variant="outline">{newsCategoryLabels[article.category]}</Badge>
        </div>
        <h2 className="font-headline text-3xl leading-[1.08] tracking-[0.035em] uppercase transition-colors group-hover:text-primary sm:text-4xl md:text-[2.6rem]">
          {article.headline}
        </h2>
        <p className="max-w-2xl text-base leading-7 text-foreground-warm md:text-lg">
          {article.summary}
        </p>
        <div className="flex flex-wrap gap-3 text-sm">
          <span>
            {article.language === "en" ? "AI summary · Sources" : "สรุปโดย AI · แหล่งข่าว"}
          </span>
          {article.sources.map((source) => (
            <a
              className="text-primary underline"
              href={source.url}
              key={source.url}
              onClick={() => recordNewsOpen(article.id, signedIn)}
              rel="noopener noreferrer"
              target="_blank"
              title={source.title}
            >
              {source.domain}
            </a>
          ))}
        </div>
        <a
          className="mt-2 border-b-2 border-primary pb-1 font-headline text-2xl uppercase text-primary transition-colors hover:border-foreground hover:text-foreground"
          href={article.primaryUrl}
          onClick={() => recordNewsOpen(article.id, signedIn)}
          rel="noopener noreferrer"
          target="_blank"
        >
          {article.language === "en" ? "Read original story" : "อ่านต้นฉบับ"}
        </a>
      </div>
    </article>
  );
}

function TrendingTopics({ articles, signedIn }: { articles: NewsArticle[]; signedIn: boolean }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <TrendingUp className="size-5 text-primary" />
        <CardTitle className="tracking-[0.04em]">Trending Topics</CardTitle>
      </CardHeader>
      <CardContent className="p-3">
        {articles.length > 0 ? (
          <ol>
            {articles.slice(0, 5).map((article, index) => (
              <li className="border-b border-border last:border-0" key={article.id}>
                <a
                  className="grid grid-cols-[1fr_auto] items-center gap-3 px-2 py-4 transition-colors hover:bg-surface-elevated"
                  href={article.primaryUrl}
                  onClick={() => recordNewsOpen(article.id, signedIn)}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <span className="min-w-0">
                    <span className="block font-label text-[0.6rem] tracking-[0.1em] text-muted-foreground uppercase">
                      {newsCategoryLabels[article.category]}
                    </span>
                    <span className="mt-1 block line-clamp-2 text-base leading-5">
                      {article.headline}
                    </span>
                  </span>
                  <span className="font-label text-xs text-muted-foreground">#{index + 1}</span>
                </a>
              </li>
            ))}
          </ol>
        ) : (
          <p className="p-4 text-sm leading-6 text-muted-foreground">
            ยังไม่มีหัวข้อที่กำลังมาแรงจาก News API
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function AiFeedWidget({ context }: { context: NewsAiContext | null }) {
  const intensity = context?.intensity ?? null;
  return (
    <Card className="goal-news-ai-glow relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute -right-12 -top-12 size-36 rounded-full bg-primary/15 blur-3xl"
      />
      <CardContent className="relative flex flex-col gap-4 p-5">
        <div className="flex items-center gap-2 font-label text-[0.65rem] font-bold tracking-[0.12em] text-primary uppercase">
          <BrainCircuit className="size-5" />
          {context?.isLive ? "AI Live Match Feed" : "AI Match Context"}
        </div>
        {context ? (
          <>
            <div>
              <p className="font-label text-[0.65rem] tracking-[0.1em] text-muted-foreground uppercase">
                {context.homeName} vs {context.awayName}
              </p>
              <h2 className="mt-2 font-headline text-2xl leading-tight tracking-[0.035em] uppercase">
                {context.keyFactor ?? "AI analysis is waiting for verified match data"}
              </h2>
            </div>
            {intensity !== null ? (
              <div>
                <Progress aria-label="AI momentum intensity" value={intensity} />
                <div className="mt-2 flex justify-between gap-4 font-label text-[0.6rem] tracking-[0.08em] text-muted-foreground uppercase">
                  <span>{context.momentumTeamName ?? "Match"} momentum</span>
                  <span>{Math.round(intensity)}% intensity</span>
                </div>
              </div>
            ) : null}
            {context.momentumExplanation ? (
              <p className="border-l-2 border-primary pl-3 text-sm leading-6 text-foreground-warm">
                {context.minute !== null ? `${context.minute}' · ` : ""}
                {context.momentumExplanation}
              </p>
            ) : null}
            <Button asChild className="mt-1 rounded-none">
              <Link href={`/match/${context.fixtureId}`}>เปิด Match Analysis</Link>
            </Button>
          </>
        ) : (
          <p className="text-sm leading-6 text-muted-foreground">
            ยังไม่มีการแข่งขันในช่วงเวลานี้ ระบบจะแสดง AI context เมื่อ Fixture API ส่งข้อมูลมา
          </p>
        )}
      </CardContent>
    </Card>
  );
}
