export type ComparisonRoute = {
  entityType: "team" | "player";
  leftId?: number;
  rightId?: number;
  language?: "en" | "th";
};

function routeId(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function comparisonRoute(params: Record<string, unknown>): ComparisonRoute | null {
  const { entityType } = params;
  if (entityType !== "team" && entityType !== "player") return null;
  const leftId = routeId(params.leftId);
  const rightId = routeId(params.rightId);
  return {
    entityType,
    ...(leftId && { leftId }),
    ...(rightId && rightId !== leftId && { rightId }),
    language: params.language === "en" ? "en" : "th",
  };
}

export function comparisonHref({ entityType, leftId, rightId, language }: ComparisonRoute) {
  const query = new URLSearchParams({ entityType });
  if (leftId) query.set("leftId", String(leftId));
  if (rightId && rightId !== leftId) query.set("rightId", String(rightId));
  if (language === "en") query.set("language", "en");
  return "/compare?" + query;
}
