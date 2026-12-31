import type { Metadata } from "next";
import { connection } from "next/server";

import { goalApi } from "@/lib/api";
import { catalogPreview } from "./catalog-preview";
import { allTypes, catalogFilters, type CatalogSearchParams } from "./catalog-route";
import { ExploreCatalog } from "./explore-catalog";

export const metadata: Metadata = {
  description: "ค้นพบลีก สโมสร และนักฟุตบอลจากข้อมูล API-Football ผ่าน GOAL",
  title: "Football Discovery Hub",
};

export default async function ExplorePage({
  searchParams,
}: {
  searchParams?: Promise<CatalogSearchParams>;
}) {
  await connection();
  const params = await searchParams;
  const selected = catalogFilters(params?.q, params?.types);
  const en = params?.language === "en";
  const api = goalApi();
  const defaultView = !selected.query && selected.types === allTypes;
  const preview = defaultView
    ? await catalogPreview((type) => api.exploreFootballCatalog({ limit: 12, types: type }))
    : null;
  const search =
    !defaultView && selected.query.length !== 1
      ? await api
          .exploreFootballCatalog({
            limit: 30,
            q: selected.query || undefined,
            types: selected.types,
          })
          .catch(() => null)
      : undefined;
  return (
    <ExploreCatalog
      key={JSON.stringify([selected, en])}
      en={en}
      initialQuery={selected.query}
      initialTypes={selected.types}
      initial={preview?.items ?? null}
      failedTypes={preview?.failedTypes}
      initialSearch={search}
    />
  );
}
