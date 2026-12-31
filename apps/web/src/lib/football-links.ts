import { allTypes, catalogQuery, type CatalogFilters } from "@/app/explore/catalog-route";

export function footballHref(
  kind: "team" | "league" | "player" | "match",
  id: number,
  en: boolean,
  seasonId?: number,
  filters?: CatalogFilters,
) {
  const query = catalogQuery(
    filters?.query ?? "",
    filters?.types ?? allTypes,
    en,
    kind === "league" ? seasonId : undefined,
  );
  return `/${kind}/${id}${query}`;
}
