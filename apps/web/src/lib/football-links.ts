export function footballHref(
  kind: "team" | "league" | "player" | "match",
  id: number,
  en: boolean,
  seasonId?: number,
) {
  const query = new URLSearchParams();
  if (kind === "league" && seasonId) query.set("seasonId", String(seasonId));
  if (en) query.set("language", "en");
  return `/${kind}/${id}${query.size ? "?" + query : ""}`;
}
