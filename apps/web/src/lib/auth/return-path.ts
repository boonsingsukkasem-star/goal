// Keep redirects local even when a query, hidden form field or cookie is forged.
const allowed =
  /^\/(?:compare|community|news(?:\?language=en)?|account|(?:match|team|league|player)\/[1-9]\d{0,15})$/;

export const returnPathCookie = "goal-auth-return";

export function authReturnPath(input: unknown): string {
  return typeof input === "string" && allowed.test(input) ? input : "/account";
}
