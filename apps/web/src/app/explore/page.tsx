import type { Metadata } from "next";
import { connection } from "next/server";

import { goalApi } from "@/lib/api";
import { catalogFilters } from "./catalog-route";
import { ExploreCatalog } from "./explore-catalog";

export const metadata: Metadata = {
  description: "ค้นพบลีก สโมสร และนักฟุตบอลจากข้อมูล API-Football ผ่าน GOAL",
  title: "Football Discovery Hub",
};

export default async function ExplorePage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string | string[]; types?: string | string[] }>;
}) {
  await connection();
  const params = await searchParams;
  const selected = catalogFilters(params?.q, params?.types);
  const types = ["league", "team", "player"] as const;
  const api = goalApi();
  const results = await Promise.allSettled(
    types.map((type) => api.exploreFootballCatalog({ limit: 12, types: type })),
  );
  const initial = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value.data : [],
  );
  const failedTypes = types.filter((type, index) => {
    const result = results[index];
    return result?.status === "rejected" || result?.value.unavailableTypes?.includes(type);
  });

  return (
    <ExploreCatalog
      key={JSON.stringify(selected)}
      initialQuery={selected.query}
      initialTypes={selected.types}
      initial={initial}
      initialError={!initial.length && failedTypes.length === types.length}
      failedTypes={failedTypes}
    />
  );
}
