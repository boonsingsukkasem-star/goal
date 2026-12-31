export const allTypes = "league,team,player";

export type CatalogSearchParams = Partial<Record<"q" | "types" | "language", string | string[]>>;
export type CatalogFilters = ReturnType<typeof catalogFilters>;

export function catalogFilters(q: unknown, types: unknown) {
  return {
    query:
      typeof q === "string"
        ? q
            .replace(/\p{Cc}/gu, " ")
            .trim()
            .slice(0, 80)
        : "",
    types: types === "team" || types === "league" || types === "player" ? types : allTypes,
  };
}

export function catalogQuery(q: string, types: string, en = false, seasonId?: number) {
  const params = new URLSearchParams();
  if (seasonId) params.set("seasonId", String(seasonId));
  if (en) params.set("language", "en");
  if (q.trim()) params.set("q", q.trim());
  if (types !== allTypes) params.set("types", types);
  return params.size ? `?${params}` : "";
}
