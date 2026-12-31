import { ApiRequestError } from "@goal-app/api-client";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { goalApi } from "@/lib/api";

import { matchAnalysisId } from "../match-ai-link";
import { MatchCommunityPanel } from "./match-community-panel";
import { MatchHero, MatchWorkspace } from "./match-workspace";
import { LiveRefresh } from "./live-refresh";
import { matchRefreshInterval } from "./match-presentation";
import { RelatedNews } from "./related-news";

export default async function MatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ fixtureId: string }>;
  searchParams: Promise<{
    newsLanguage?: string | string[];
    tab?: string | string[];
    language?: string | string[];
    analysisId?: string | string[];
  }>;
}) {
  await connection();
  const { fixtureId } = await params;
  const requestedId = Number(fixtureId);
  if (!Number.isSafeInteger(requestedId) || requestedId <= 0) notFound();
  let fixture;
  try {
    fixture = await goalApi().getFootballFixture(requestedId);
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) notFound();
    throw error;
  }
  const id = fixture.id;
  const query = await searchParams;
  const initialTab =
    query.tab === "ai" || query.tab === "lineups" || query.tab === "stats" ? query.tab : "overview";
  const language = query.language === "en" ? "en" : "th";
  const pinned = initialTab === "ai" && query.analysisId !== undefined;
  const analysisId = pinned ? matchAnalysisId(query.analysisId) : undefined;
  const missing = { fixtureId: id, status: null, analysis: null, updatedAt: null } as const;
  const ai =
    pinned && !analysisId
      ? missing
      : await goalApi()
          .getAiMatchAnalysis(
            id,
            { language, ...(analysisId ? { analysisId } : {}) },
            { signal: AbortSignal.timeout(8_000) },
          )
          .catch((error: unknown) =>
            pinned && error instanceof ApiRequestError && error.status === 404 ? missing : null,
          );
  const newsLanguage =
    query.newsLanguage === undefined ? language : query.newsLanguage === "en" ? "en" : "th";
  const relatedNews = await goalApi()
    .listMatchRelatedNews(id, { language: newsLanguage, limit: 4 })
    .catch(() => null);

  return (
    <>
      <LiveRefresh intervalMs={matchRefreshInterval(fixture)} />
      <main className="mx-auto flex min-h-screen w-full max-w-[1440px] flex-col px-4 py-6 md:px-8 md:py-8">
        <MatchHero fixture={fixture} en={language === "en"} />
        <MatchWorkspace
          key={`${id}:${initialTab}:${language}:${analysisId ?? (pinned ? "invalid" : "latest")}`}
          fixture={fixture}
          initialAi={ai}
          initialTab={initialTab}
          language={language}
          analysisId={analysisId}
          pinned={pinned}
        />

        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <MatchCommunityPanel
              fixtureId={id}
              language={language}
              analysisId={analysisId}
              initialTab={initialTab}
              startsAt={fixture.startsAt}
              teams={fixture.participants.map(({ team }) => ({ id: team.id, name: team.name }))}
            />
          </div>
          <div className="lg:col-span-7">
            <RelatedNews fixtureId={id} language={newsLanguage} result={relatedNews} />
          </div>
        </div>
      </main>
    </>
  );
}
