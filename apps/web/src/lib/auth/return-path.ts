import { catalogFilters, catalogQuery } from "@/app/explore/catalog-route";
import { comparisonHref, comparisonRoute } from "@/app/compare/comparison-link";

// Keep redirects local even when a query, hidden form field or cookie is forged.
const simple =
  /^\/(?:compare|community(?:#(?:followed-matches|notification-history))?|news(?:\?language=en)?|account)$/;
const profile = /^\/(match|team|league|player)\/([1-9]\d{0,15})(\?.*)?$/;
const analysis =
  /^\?tab=ai(?:&language=(?:en|th))?(?:&analysisId=[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})?$/i;

export const returnPathCookie = "goal-auth-return";

export function authReturnPath(input: unknown): string {
  // A profile may carry an 80-character percent-encoded Thai search.
  if (typeof input !== "string" || input.length > 820) return "/account";
  if (simple.test(input)) return input;
  if (input.startsWith("/compare?")) {
    const draft = comparisonRoute(Object.fromEntries(new URLSearchParams(input.slice(9))));
    // Exact round-trip also rejects duplicate keys, fragments and unexpected parameters.
    return draft && (draft.leftId || draft.rightId) && comparisonHref(draft) === input
      ? input
      : "/account";
  }
  const match = profile.exec(input);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return "/account";
  const [, kind, , query] = match;
  if (!query) return input;
  if (kind === "match") {
    if (/^\?newsLanguage=(?:en|th)$/.test(query)) return input;
    const view = query.replace(/&newsLanguage=(?:en|th)$/, "");
    return analysis.test(view) ||
      /^\?(?:tab=(?:lineups|stats)(?:&language=en)?|language=en)$/.test(view)
      ? input
      : "/account";
  }
  const params = new URLSearchParams(query);
  const season = params.get("seasonId");
  const seasonId = season === null ? undefined : Number(season);
  if (
    seasonId !== undefined &&
    (kind !== "league" || !Number.isSafeInteger(seasonId) || seasonId <= 0)
  )
    return "/account";
  const filters = catalogFilters(params.get("q"), params.get("types"));
  return catalogQuery(filters.query, filters.types, params.get("language") === "en", seasonId) ===
    query
    ? input
    : "/account";
}
