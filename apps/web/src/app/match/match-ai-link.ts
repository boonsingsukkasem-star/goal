import type { AiLanguage } from "@goal-app/contracts";

export type MatchTab = "ai" | "lineups" | "overview" | "stats";
export type MatchView = { tab: MatchTab; language: AiLanguage; analysisId?: string };

export function matchTab(value: unknown): MatchTab {
  return value === "ai" || value === "lineups" || value === "stats" ? value : "overview";
}

// Keep IDs compatible with the login return-path allowlist.
const analysisUuid = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

export function matchAnalysisId(value: unknown) {
  return typeof value === "string" && analysisUuid.test(value) ? value : undefined;
}

export function matchAiHref(fixtureId: number, language: AiLanguage = "th", analysisId?: string) {
  const params = new URLSearchParams({ tab: "ai", language: language === "en" ? "en" : "th" });
  const id = matchAnalysisId(analysisId);
  if (id) params.set("analysisId", id);
  return `/match/${fixtureId}?${params}`;
}

export function matchAlertHref(
  fixtureId: number,
  language?: AiLanguage,
  tab?: "lineups" | "stats",
) {
  const params = new URLSearchParams();
  if (tab) params.set("tab", tab);
  if (language === "en") params.set("language", "en");
  return `/match/${fixtureId}${params.size ? "?" + params : ""}`;
}

export function matchViewHref(fixtureId: number, view: MatchView, newsLanguage?: AiLanguage) {
  const { tab, language, analysisId } = view;
  const path =
    tab === "ai"
      ? matchAiHref(fixtureId, language, analysisId)
      : matchAlertHref(fixtureId, language, tab === "overview" ? undefined : tab);
  if (!newsLanguage || newsLanguage === language) return path;
  return path + (path.includes("?") ? "&" : "?") + "newsLanguage=" + newsLanguage;
}
