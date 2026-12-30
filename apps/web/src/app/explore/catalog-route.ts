export const allTypes = "league,team,player";

export function catalogFilters(q: unknown, types: unknown) {
  return {
    query: typeof q === "string" ? q.trim().slice(0, 80) : "",
    types: types === "team" || types === "league" || types === "player" ? types : allTypes,
  };
}

export function catalogQuery(q: string, types: string) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (types !== allTypes) params.set("types", types);
  return params.size ? `?${params}` : "";
}
