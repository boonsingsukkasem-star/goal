import type { Metadata } from "next";
import { connection } from "next/server";

import { goalApi } from "@/lib/api";

import { AiComparePanel } from "./ai-compare-panel";
import { comparisonRoute, type ComparisonRoute } from "./comparison-link";

export const metadata: Metadata = {
  description: "เปรียบเทียบนักเตะหรือทีมฟุตบอลด้วยข้อมูลจริง พร้อมข้อสรุปที่อธิบายได้จาก AI",
  title: "AI Comparison Tool",
};

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const draft: ComparisonRoute | null =
    comparisonRoute(params) ??
    (params.language === "en" ? { entityType: "player", language: "en" } : null);
  if (draft) {
    const api = goalApi();
    const read = async (id?: number) => {
      if (!id) return null;
      try {
        const options = { signal: AbortSignal.timeout(8000) };
        const profile =
          draft.entityType === "team"
            ? await api.getFootballTeam(id, options)
            : await api.getFootballPlayer(id, options);
        return (
          "team" in profile
            ? profile.team.id === id && draft.entityType === "team"
            : profile.player.id === id && draft.entityType === "player"
        )
          ? profile
          : ("error" as const);
      } catch {
        return "error" as const;
      }
    };
    const [left, right] = await Promise.all([read(draft.leftId), read(draft.rightId)]);
    return <AiComparePanel key={JSON.stringify(draft)} initialDraft={{ ...draft, left, right }} />;
  }
  const initial = await goalApi()
    .listFootballComparisonOptions({ entityType: "player", page: 1, perPage: 20 })
    .catch(() => ({
      data: [],
      generatedAt: new Date().toISOString(),
      hasMore: false,
      page: 1,
      perPage: 20,
      query: null,
      source: undefined,
      message: null,
    }));

  return (
    <AiComparePanel
      initialHasMore={initial.hasMore}
      initialItems={initial.data}
      initialSource={initial.source}
      initialMessage={initial.message}
    />
  );
}
