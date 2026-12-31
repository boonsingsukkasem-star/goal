export function communitySection(value: unknown) {
  return value === "inbox" || value === "follows" ? value : undefined;
}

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

export function notificationDestination(data?: Record<string, unknown>, englishFallback = false) {
  const english = data?.language === "en" || (data?.language == null && englishFallback);
  const language = english ? { language: "en" as const } : {};
  const trending = data?.category === "trending_news";
  const articleId = isArticleId(data?.articleId) ? data.articleId : null;
  if (articleId || trending || data?.category === "breaking_news") {
    const params = {
      ...(articleId && { articleId }),
      ...(trending && { tab: "trending" }),
      ...language,
    };
    return { pathname: "/news" as const, ...(Object.keys(params).length && { params }) };
  }
  const fixtureId = footballRouteId(data?.fixtureId);
  if (fixtureId && data?.category === "lineup") {
    return {
      pathname: "/match/[fixtureId]" as const,
      params: { fixtureId: String(fixtureId), tab: "lineups" as const, ...language },
    };
  }
  const analysisId = isUuid(data?.analysisId) ? data.analysisId : undefined;
  if (fixtureId && (data?.category === "ai_context" || (data?.category == null && analysisId))) {
    return {
      pathname: "/match/[fixtureId]" as const,
      params: {
        fixtureId: String(fixtureId),
        tab: "ai",
        language: english ? "en" : "th",
        ...(analysisId ? { analysisId } : {}),
      },
    };
  }
  return fixtureId
    ? {
        pathname: "/match/[fixtureId]" as const,
        params: { fixtureId: String(fixtureId), ...language },
      }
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
