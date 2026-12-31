import type { FootballCatalogResponse } from "@goal-app/api-client";

export const previewTypes = ["league", "team", "player"] as const;

export async function catalogPreview(
  fetchType: (type: (typeof previewTypes)[number]) => Promise<FootballCatalogResponse>,
) {
  const results = await Promise.allSettled(previewTypes.map(fetchType));
  const items = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value.data : [],
  );
  const failedTypes = previewTypes.filter((type, index) => {
    const result = results[index];
    return result?.status === "rejected" || result?.value.unavailableTypes?.includes(type);
  });
  return { items, failedTypes };
}
