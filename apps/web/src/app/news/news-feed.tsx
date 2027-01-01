"use client";

import {
  listFootballNews,
  listMyFootballNews,
  listTrendingFootballNews,
  memberRead,
  memberRequest,
  isSessionError,
  type NewsArticlePage,
  type PersonalizedNewsResponse,
} from "@goal-app/api-client";
import type { NewsArticle, NewsCategory, NewsLanguage } from "@goal-app/contracts";
import { Brain as BrainCircuit, Refresh as RefreshCw, GraphUp as TrendingUp } from "iconoir-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useCommunityUser } from "@/components/community/use-community-user";
import {
  newsFilters,
  newsHref,
  storyHref,
  type NewsMode as Mode,
} from "@/components/news/news-links";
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

import { matchAiHref } from "../match/match-ai-link";
import type { NewsAiContext } from "./news-data";

type PublicMode = NewsCategory | "latest" | "trending";

type NewsFeedProps = {
  language?: NewsLanguage;
  initialMode?: Mode;
  initialCategoryPage?: NewsArticlePage | null;
  aiContext?: NewsAiContext | null;
  initialError?: boolean;
  feedStatus?: "current" | "stale" | "unavailable";
  initialTrendingError?: boolean;
  initialTrendingStatus?: NewsArticlePage["feedStatus"];
  initialLatest?: NewsArticle[];
  initialNextCursor?: string | null;
  initialTrending?: NewsArticle[];
};

const reasonLabels = {
  th: {
    favorite_team: "ทีมโปรด",
    favorite_player: "นักเตะโปรด",
    favorite_league: "ลีกโปรด",
    trending: "กำลังมาแรง",
  },
  en: {
    favorite_team: "Favorite team",
    favorite_player: "Favorite player",
    favorite_league: "Favorite league",
    trending: "Trending",
  },
};
type FeedPage = NewsArticlePage & { error?: boolean; loading?: boolean };
const emptyPage: FeedPage = { data: [], nextCursor: null };

type PersonalPage = {
  owner: string;
  data: PersonalizedNewsResponse["data"];
  error: boolean;
  expired?: boolean;
  feedStatus?: NewsArticlePage["feedStatus"];
};

export function visiblePersonalPage(page: PersonalPage | null, userId: string | null | undefined) {
  return userId && page?.owner === userId ? page : null;
}

export function refreshTargets(mode: Mode, signedIn: boolean): Mode[] {
  if (mode === "latest" || (mode === "personalized" && !signedIn)) return ["latest"];
  return ["latest", mode];
}

export function NewsFeed({
  language = "th",
  initialMode = "personalized",
  initialCategoryPage,
  aiContext = null,
  initialError = false,
  feedStatus,
  initialTrendingError = false,
  initialTrendingStatus,
  initialLatest = [],
  initialNextCursor = null,
  initialTrending = [],
}: NewsFeedProps) {
  const english = language === "en";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [pages, setPages] = useState<Partial<Record<PublicMode, FeedPage>>>({
    latest: { data: initialLatest, nextCursor: initialNextCursor, error: initialError, feedStatus },
    trending: {
      data: initialTrending,
      nextCursor: null,
      error: initialTrendingError,
      feedStatus: initialTrendingStatus,
    },
    ...(initialCategoryPage !== undefined
      ? { [initialMode]: initialCategoryPage ?? { ...emptyPage, error: true } }
      : {}),
  });
  const userId = useCommunityUser();

  const [personalPage, setPersonalPage] = useState<PersonalPage | null>(null);
  const visible = visiblePersonalPage(personalPage, userId);
  const signedIn = userId === undefined ? null : Boolean(userId) && !visible?.expired;
  // Discard the old session's cache even if the same account signs back in.
  if (personalPage && !visible) setPersonalPage(null);
  const personalized = visible?.data ?? [];
  const personalizationError = visible?.error ?? false;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!userId || mode !== "personalized") return;
    const controller = new AbortController();
    const { signal } = controller;
    void memberRead(signal, async (requestSignal) =>
      listMyFootballNews(
        { language, limit: 50 },
        await memberRequest(userId, configureGoalBrowserApi({ optionalAuth: true }), requestSignal),
      ),
    )
      .then(({ data, feedStatus }) => {
        if (!signal.aborted) setPersonalPage({ owner: userId, data, error: false, feedStatus });
      })
      .catch((error) => {
        if (!signal.aborted)
          setPersonalPage({ owner: userId, data: [], error: true, expired: isSessionError(error) });
      });
    return () => controller.abort();
  }, [attempt, language, mode, userId]);

  const publicMode = mode === "personalized" ? "latest" : mode;
  const page = pages[publicMode] ?? emptyPage;
  const personalLoading = mode === "personalized" && signedIn && !visible;
  const showingPersonalized = mode === "personalized" && signedIn && personalized.length > 0;
  const items = showingPersonalized
    ? personalized.map(({ article, reasons }) => ({
        article,
        reasons: reasons.map((reason) => reasonLabels[language][reason]),
      }))
    : page.data.map((article) => ({ article, reasons: [] as string[] }));
  // An empty personalized response can be current while its public fallback is stale.
  const status = showingPersonalized
    ? (visible?.feedStatus ?? page.feedStatus)
    : (page.feedStatus ?? pages.latest?.feedStatus);
  const personalUnavailable = mode === "personalized" && visible?.feedStatus === "unavailable";
  const stale = status === "stale";
  const unavailable = status === "unavailable" || (personalUnavailable && !page.data.length);
  const lastUpdate =
    showingPersonalized || mode === "trending"
      ? items.reduce<string | undefined>(
          (latest, { article }) =>
            !latest || article.discoveredAt > latest ? article.discoveredAt : latest,
          undefined,
        )
      : pages.latest?.data[0]?.discoveredAt;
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
      if (target === "personalized") {
        setPersonalPage(null);
        setAttempt((value) => value + 1);
      } else void loadPage(target);
    }
  }

  const selectMode = (nextMode: Mode) => {
    setMode(nextMode);
    window.history.replaceState(null, "", newsHref(language, nextMode));
    if (nextMode !== "personalized" && !pages[nextMode]) void loadPage(nextMode);
  };

  return (
    <main
      lang={language}
      className="mx-auto grid min-h-screen w-full max-w-[1440px] grid-cols-4 gap-4 px-4 py-6 md:grid-cols-12 md:px-8 md:py-16"
    >
      <h1 className="sr-only">
        {english ? "Football news and AI analysis" : "ข่าวฟุตบอลและบทวิเคราะห์ AI"}
      </h1>
      <div className="col-span-4 flex min-w-0 flex-col gap-10 md:col-span-8">
        <section
          aria-label={english ? "News filters" : "ตัวกรองข่าว"}
          className="flex flex-wrap items-center gap-3"
        >
          <nav aria-label={english ? "News language" : "ภาษาข่าว"} className="flex gap-1">
            {(["th", "en"] as const).map((code) => (
              <Button
                asChild
                key={code}
                size="sm"
                variant={language === code ? "default" : "outline"}
              >
                <Link
                  aria-current={language === code ? "page" : undefined}
                  href={newsHref(code, mode)}
                  prefetch={false}
                >
                  {code === "th" ? "ไทย" : "English"}
                </Link>
              </Button>
            ))}
          </nav>
          <ToggleGroup
            aria-label={english ? "News filters" : "ตัวกรองข่าว"}
            className="max-w-full flex-wrap"
            onValueChange={(value) => value && selectMode(value as Mode)}
            type="single"
            value={mode}
            variant="outline"
          >
            {newsFilters.map((filter) => (
              <ToggleGroupItem key={filter.mode} value={filter.mode}>
                {filter.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>

        {stale && lastUpdate && !personalLoading ? (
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
              disabled={pages.latest?.loading || page.loading}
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
            {page.data.length
              ? (english
                  ? stale
                    ? "Showing archived news"
                    : "Showing latest news"
                  : stale
                    ? "กำลังแสดงข่าวย้อนหลัง"
                    : "กำลังแสดงข่าวล่าสุด") + " · "
              : ""}
            <Link
              className="text-primary hover:underline"
              href={
                english
                  ? `/login?next=${encodeURIComponent(newsHref(language))}`
                  : "/login?next=/news"
              }
            >
              {english ? "Sign in" : "เข้าสู่ระบบ"}
            </Link>{" "}
            {english
              ? "for news about your favorite teams, players and leagues"
              : "เพื่อปรับ feed ตามทีม นักเตะ และลีกโปรด"}
          </p>
        ) : null}

        {mode === "personalized" &&
        visible &&
        signedIn &&
        !showingPersonalized &&
        (!personalUnavailable || page.data.length > 0) ? (
          <div
            className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground"
            role="status"
          >
            {personalizationError || personalUnavailable
              ? english
                ? "Could not load your news"
                : "โหลดข่าวเฉพาะคุณไม่สำเร็จ"
              : english
                ? "No personalized stories yet"
                : "ยังไม่มีข่าวเฉพาะคุณ"}
            {page.data.length > 0
              ? english
                ? " · Showing public news"
                : " · กำลังแสดงข่าวทั่วไป"
              : null}
            {personalizationError || personalUnavailable ? (
              <Button
                onClick={() => {
                  setPersonalPage(null);
                  setAttempt((value) => value + 1);
                }}
                size="sm"
                variant="outline"
              >
                {english ? "Retry" : "ลองใหม่"}
              </Button>
            ) : null}
          </div>
        ) : null}

        {personalLoading || (page.loading && !featured) ? (
          <StatePanel
            action={<Spinner className="text-primary" />}
            className="min-h-[25rem]"
            title={
              personalLoading
                ? english
                  ? "Loading your news…"
                  : "กำลังโหลดข่าวเฉพาะคุณ…"
                : english
                  ? "Loading news…"
                  : "กำลังรวบรวมข่าว…"
            }
          />
        ) : featured ? (
          <FeaturedStory
            article={featured.article}
            mode={mode}
            reasons={featured.reasons}
            owner={signedIn ? userId : null}
            stale={stale}
          />
        ) : (
          <StatePanel
            action={
              page.error || unavailable ? (
                <Button onClick={refreshVisibleNews}>
                  <RefreshCw /> {english ? "Retry" : "ลองใหม่"}
                </Button>
              ) : undefined
            }
            className="min-h-[25rem]"
            description={
              page.error || unavailable
                ? english
                  ? "Please try again."
                  : "กรุณาลองโหลดข่าวอีกครั้ง"
                : english
                  ? "Try another category or language."
                  : "ลองเลือกหมวดหรือภาษาอื่น"
            }
            title={
              page.error
                ? english
                  ? "Could not load news"
                  : "โหลดข่าวไม่สำเร็จ"
                : unavailable
                  ? english
                    ? "News updates are temporarily unavailable"
                    : "ระบบอัปเดตข่าวไม่พร้อมใช้งานชั่วคราว"
                  : english
                    ? "No stories in this category yet"
                    : "ยังไม่มีข่าวในหมวดนี้"
            }
          />
        )}

        {!personalLoading && feedItems.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {feedItems.map(({ article, reasons }, index) => (
              <NewsCard
                article={article}
                imageIndex={(index + 1) % NEWS_IMAGES.length}
                key={article.id}
                mode={mode}
                reasons={reasons}
                owner={signedIn ? userId : null}
              />
            ))}
          </div>
        ) : null}

        {!personalLoading && !showingPersonalized && page.error && featured ? (
          <p className="text-center text-sm text-destructive" role="alert">
            {english
              ? "Could not load news. Please try again."
              : "โหลดข่าวไม่สำเร็จ โปรดลองอีกครั้ง"}
            {!page.nextCursor ? (
              <Button variant="link" onClick={refreshVisibleNews}>
                {english ? "Retry" : "ลองใหม่"}
              </Button>
            ) : null}
          </p>
        ) : null}
        {!personalLoading && !showingPersonalized && page.nextCursor ? (
          <Button
            className="self-center rounded-none"
            disabled={page.loading}
            onClick={() => void loadPage(publicMode, page.nextCursor ?? undefined)}
            variant="outline"
          >
            {page.loading
              ? english
                ? "Loading…"
                : "กำลังโหลด…"
              : english
                ? "Load more stories"
                : "โหลดข่าวเพิ่มเติม"}
          </Button>
        ) : null}
      </div>

      <aside className="col-span-4 mt-10 flex min-w-0 flex-col gap-10 md:col-span-4 md:mt-0">
        {pages.trending?.loading && !pages.trending.data.length ? (
          <StatePanel
            title={english ? "Loading trending news…" : "กำลังโหลดข่าวมาแรง…"}
            action={<Spinner />}
          />
        ) : pages.trending?.error || pages.trending?.feedStatus === "unavailable" ? (
          <StatePanel
            title={
              pages.trending.error
                ? english
                  ? "Could not load trending news"
                  : "โหลดข่าวมาแรงไม่สำเร็จ"
                : english
                  ? "Trending news is temporarily unavailable"
                  : "ข่าวมาแรงไม่พร้อมใช้งานชั่วคราว"
            }
            action={
              <Button onClick={() => void loadPage("trending")}>
                {english ? "Retry" : "ลองใหม่"}
              </Button>
            }
          />
        ) : (
          <TrendingTopics
            articles={pages.trending?.data ?? []}
            english={english}
            mode={mode}
            stale={pages.trending?.feedStatus === "stale"}
          />
        )}
        <AiFeedWidget context={aiContext} english={english} />
      </aside>
    </main>
  );
}

function FeaturedStory({
  article,
  mode,
  reasons,
  owner,
  stale,
}: {
  article: NewsArticle;
  mode: Mode;
  reasons: string[];
  owner: string | null | undefined;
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
          <Link href={storyHref(article, mode)} prefetch={false}>
            {article.headline}
          </Link>
        </h2>
        {reasons.length ? (
          <p className="font-label text-xs text-primary">{reasons.join(" · ")}</p>
        ) : null}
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
              onClick={() => recordNewsOpen(article.id, owner)}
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
          onClick={() => recordNewsOpen(article.id, owner)}
          rel="noopener noreferrer"
          target="_blank"
        >
          {article.language === "en" ? "Read original story" : "อ่านต้นฉบับ"}
        </a>
      </div>
    </article>
  );
}

function TrendingTopics({
  articles,
  english,
  mode,
  stale,
}: {
  articles: NewsArticle[];
  english: boolean;
  mode: Mode;
  stale: boolean;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <TrendingUp className="size-5 text-primary" />
        <CardTitle className="tracking-[0.04em]">Trending Topics</CardTitle>
      </CardHeader>
      <CardContent className="p-3">
        {stale && mode !== "trending" ? (
          <p className="px-2 text-sm text-muted-foreground">
            {english ? "News updates are delayed" : "ข่าวใหม่อัปเดตล่าช้า"}
          </p>
        ) : null}
        {articles.length > 0 ? (
          <ol>
            {articles.slice(0, 5).map((article, index) => (
              <li className="border-b border-border last:border-0" key={article.id}>
                <Link
                  className="grid grid-cols-[1fr_auto] items-center gap-3 px-2 py-4 transition-colors hover:bg-surface-elevated"
                  href={storyHref(article, mode)}
                  prefetch={false}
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
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="p-4 text-sm leading-6 text-muted-foreground">
            {english ? "No trending topics yet" : "ยังไม่มีหัวข้อที่กำลังมาแรง"}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function AiFeedWidget({ context, english }: { context: NewsAiContext | null; english: boolean }) {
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
          AI Match Context
        </div>
        {context ? (
          <>
            <div>
              <p className="font-label text-[0.65rem] tracking-[0.1em] text-muted-foreground uppercase">
                {context.homeName} vs {context.awayName}
              </p>
              <h2 className="mt-2 font-headline text-2xl leading-tight tracking-[0.035em] uppercase">
                {context.keyFactor ??
                  (english ? "No analysis available yet" : "ยังไม่มีบทวิเคราะห์สำหรับคู่นี้")}
              </h2>
            </div>
            {context.generatedAt && (
              <time className="text-xs text-muted-foreground" dateTime={context.generatedAt}>
                {english ? "Analyzed " : "วิเคราะห์เมื่อ "}
                {new Date(context.generatedAt).toLocaleString(english ? "en-GB" : "th-TH", {
                  timeZone: "Asia/Bangkok",
                  dateStyle: "short",
                  timeStyle: "short",
                })}
                {english ? " (Bangkok)" : " น. (เวลาไทย)"}
              </time>
            )}
            {intensity !== null ? (
              <div>
                <Progress aria-label="AI momentum intensity" value={intensity} />
                <div className="mt-2 flex justify-between gap-4 font-label text-[0.6rem] tracking-[0.08em] text-muted-foreground uppercase">
                  <span>{context.momentumTeamName ?? "Match"} momentum</span>
                  <span>{Math.round(intensity)}/100</span>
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
              <Link href={matchAiHref(context.fixtureId, english ? "en" : "th")}>
                {english ? "Open match analysis" : "เปิด Match Analysis"}
              </Link>
            </Button>
          </>
        ) : (
          <p className="text-sm leading-6 text-muted-foreground">
            {english
              ? "No match is available for analysis right now."
              : "ยังไม่มีการแข่งขันสำหรับบทวิเคราะห์ในช่วงเวลานี้"}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
