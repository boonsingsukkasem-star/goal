// Native deep links arrive as untrusted strings, push payloads can use numbers.
export function footballRouteId(value: unknown): number | null {
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function comparisonRouteIds(params: { leftId?: unknown; rightId?: unknown }) {
  const leftId = footballRouteId(params.leftId);
  const rightId = footballRouteId(params.rightId);
  return {
    ...(leftId && { leftId: String(leftId) }),
    ...(rightId && rightId !== leftId && { rightId: String(rightId) }),
  };
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export const isArticleId = isUuid;

export function notificationDestination(data?: Record<string, unknown>) {
  if (isArticleId(data?.articleId)) {
    return { pathname: "/news" as const, params: { articleId: data.articleId } };
  }
  if (data?.category === "breaking_news" || data?.category === "trending_news") {
    return { pathname: "/news" as const };
  }
  const fixtureId = footballRouteId(data?.fixtureId);
  const analysisId = isUuid(data?.analysisId) ? data.analysisId : undefined;
  if (fixtureId && (analysisId || data?.category === "ai_context")) {
    return {
      pathname: "/match/[fixtureId]" as const,
      params: {
        fixtureId: String(fixtureId),
        tab: "ai",
        language: data?.language === "en" ? "en" : "th",
        ...(analysisId ? { analysisId } : {}),
      },
    };
  }
  return fixtureId
    ? { pathname: "/match/[fixtureId]" as const, params: { fixtureId: String(fixtureId) } }
    : null;
}

export function openNotification(
  data: Record<string, unknown> | undefined,
  markRead: (id: string) => Promise<unknown>,
) {
  if (isUuid(data?.notificationId)) {
    void markRead(data.notificationId).catch(() => undefined);
  }
  return notificationDestination(data) ?? "/community";
}
