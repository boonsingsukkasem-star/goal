import type { Metadata } from "next";
import { connection } from "next/server";

import { goalApi } from "@/lib/api";
import { ExploreCatalog } from "./explore-catalog";

export const metadata: Metadata = {
  description: "ค้นพบลีก สโมสร และนักฟุตบอลจากข้อมูล API-Football ผ่าน GOAL",
  title: "Football Discovery Hub",
};

export default async function ExplorePage() {
  await connection();
  const types = ["league", "team", "player"] as const;
  const api = goalApi();
  const results = await Promise.allSettled(
    types.map((type) => api.exploreFootballCatalog({ limit: 12, types: type })),
  );
  const initial = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value.data : [],
  );

  return (
    <ExploreCatalog
      initial={initial}
      initialError={results.every((result) => result.status === "rejected")}
      failedTypes={types.filter((_, index) => results[index]?.status === "rejected")}
    />
  );
}
