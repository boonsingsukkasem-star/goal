// Keep redirects local even when a query, hidden form field or cookie is forged.
const simple = /^\/(?:compare|community|news(?:\?language=en)?|account)$/;
const profile = /^\/(match|team|league|player)\/([1-9]\d{0,15})(\?.*)?$/;
const analysis =
  /^\?tab=ai(?:&language=(?:en|th))?(?:&analysisId=[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})?$/i;

export const returnPathCookie = "goal-auth-return";

export function authReturnPath(input: unknown): string {
  if (typeof input !== "string" || input.length > 160) return "/account";
  if (simple.test(input)) return input;
  const match = profile.exec(input);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return "/account";
  const [, kind, , query] = match;
  if (
    !query ||
    (kind === "match" &&
      (analysis.test(query) ||
        /^\?(?:tab=(?:lineups|stats)(?:&language=en)?|language=en)$/.test(query)))
  )
    return input;
  const season = kind === "league" && /^\?seasonId=([1-9]\d{0,15})$/.exec(query);
  return season && Number.isSafeInteger(Number(season[1])) ? input : "/account";
}
