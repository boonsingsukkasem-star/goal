import type { AiLanguage } from "@goal-app/contracts";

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
