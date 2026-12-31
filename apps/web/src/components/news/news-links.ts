import type { NewsArticle, NewsCategory, NewsLanguage } from "@goal-app/contracts";
import { matchAnalysisId, matchViewHref, type MatchView } from "@/app/match/match-ai-link";

export type NewsMode = NewsCategory | "latest" | "trending" | "personalized";

export const newsFilters = [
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
] as const satisfies ReadonlyArray<{ label: string; mode: NewsMode }>;

export function newsMode(value: unknown): NewsMode {
  return newsFilters.find(({ mode }) => mode === value)?.mode ?? "personalized";
}

function newsParams(language: NewsLanguage, mode: NewsMode) {
  const params = new URLSearchParams();
  if (language === "en") params.set("language", language);
  if (mode !== "personalized") params.set("mode", mode);
  return params;
}

export function newsHref(language: NewsLanguage, mode: NewsMode = "personalized") {
  const query = newsParams(language, mode);
  return query.size ? `/news?${query}` : "/news";
}

export function storyHref(
  article: Pick<NewsArticle, "id" | "language">,
  mode: NewsMode = "personalized",
  fixtureId?: number,
  view?: MatchView,
) {
  const params = newsParams(article.language, mode);
  // The native feed defaults to Latest when no origin is specified.
  if (!fixtureId && mode === "personalized") params.set("mode", mode);
  params.set("articleId", article.id);
  if (fixtureId) {
    params.set("fixtureId", String(fixtureId));
    if (view?.tab && view.tab !== "overview") params.set("matchTab", view.tab);
    if (view?.language === "en") params.set("matchLanguage", "en");
    const id = view?.tab === "ai" && matchAnalysisId(view.analysisId);
    if (id) params.set("analysisId", id);
  }
  return `/news?${params}`;
}

export function relatedHref(fixtureId: number, language: NewsLanguage, view: MatchView) {
  return matchViewHref(fixtureId, view, language) + "#related-news";
}
