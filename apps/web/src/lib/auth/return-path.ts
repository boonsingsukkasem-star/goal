import { comparisonHref, comparisonRoute } from "@/app/compare/comparison-link";

// Keep redirects local even when a query, hidden form field or cookie is forged.
const simple =
  /^\/(?:compare|community(?:#(?:followed-matches|notification-history))?|news(?:\?language=en)?|account)$/;
const profile = /^\/(match|team|league|player)\/([1-9]\d{0,15})(\?.*)?$/;
const analysis =
  /^\?tab=ai(?:&language=(?:en|th))?(?:&analysisId=[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})?$/i;

export const returnPathCookie = "goal-auth-return";

export function authReturnPath(input: unknown): string {
  if (typeof input !== "string" || input.length > 160) return "/account";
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
  if (query === "?language=en") return input;
  const season = kind === "league" && /^\?seasonId=([1-9]\d{0,15})(?:&language=en)?$/.exec(query);
  return season && Number.isSafeInteger(Number(season[1])) ? input : "/account";
}
