import { footballRouteId } from "./route-ids";

function language(en: boolean) {
  return en ? { language: "en" as const } : {};
}

export function leagueHref(leagueId: number, en: boolean, season?: number | null) {
  const seasonId = footballRouteId(season);
  return {
    pathname: "/league/[leagueId]" as const,
    params: { leagueId, ...(seasonId && { seasonId }), ...language(en) },
  };
}

export function teamHref(teamId: number, en: boolean) {
  return { pathname: "/team/[teamId]" as const, params: { teamId, ...language(en) } };
}

export function playerHref(playerId: number, en: boolean) {
  return { pathname: "/player/[playerId]" as const, params: { playerId, ...language(en) } };
}

export function compareHref(
  entityType: "team" | "player",
  leftId: number,
  en: boolean,
  rightId?: number,
) {
  return {
    pathname: "/compare" as const,
    params: {
      entityType,
      leftId,
      ...(rightId && rightId !== leftId ? { rightId } : {}),
      ...language(en),
    },
  };
}

export function matchHref(fixtureId: number, en: boolean) {
  return { pathname: "/match/[fixtureId]" as const, params: { fixtureId, ...language(en) } };
}

export function authHref(en = false) {
  return en ? { pathname: "/auth" as const, params: language(en) } : ("/auth" as const);
}
