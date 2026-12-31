import type { Href } from "expo-router";

import { secureSessionStorage } from "@/lib/auth/secure-storage";
import { footballRouteId } from "@/lib/route-ids";

const key = "signup-destination";
const lifetime = 60 * 60 * 1000;

// Keep the provider callback URL exact. Never persist or navigate to a raw URL from a deep link.
function allowedDestination(pathname: unknown, params: Record<string, unknown> = {}): Href | null {
  switch (pathname) {
    case "/community":
      return { pathname };
    case "/compare":
      return {
        pathname,
        params: {
          entityType: params.entityType === "player" ? "player" : "team",
          language: params.language === "en" ? "en" : "th",
        },
      };
    case "/news":
      return {
        pathname,
        params: {
          tab: params.tab === "personalized" || params.tab === "trending" ? params.tab : "latest",
          language: params.language === "en" ? "en" : "th",
        },
      };
    case "/match/[fixtureId]": {
      const fixtureId = footballRouteId(params.fixtureId);
      return fixtureId ? { pathname, params: { fixtureId } } : null;
    }
    case "/league/[leagueId]": {
      const leagueId = footballRouteId(params.leagueId);
      const seasonId = footballRouteId(params.seasonId);
      return leagueId
        ? { pathname, params: { leagueId, ...(seasonId ? { seasonId } : {}) } }
        : null;
    }
    case "/team/[teamId]": {
      const teamId = footballRouteId(params.teamId);
      return teamId ? { pathname, params: { teamId } } : null;
    }
    case "/player/[playerId]": {
      const playerId = footballRouteId(params.playerId);
      return playerId ? { pathname, params: { playerId } } : null;
    }
    default:
      return null;
  }
}

export async function rememberSignupDestination(
  userId: string | undefined,
  next: unknown,
  previous?: { name: string; params?: object },
) {
  if (!userId) return;
  const destination =
    next === "community"
      ? allowedDestination("/community")
      : next == null && previous
        ? allowedDestination(`/${previous.name}`, { ...previous.params })
        : null;
  if (destination) {
    await secureSessionStorage.setItem(
      key,
      JSON.stringify({ userId, destination, expires: Date.now() + lifetime }),
    );
  }
}

export async function clearSignupDestination() {
  await secureSessionStorage.removeItem(key).catch(() => undefined);
}

export async function consumeSignupDestination(userId: string | undefined): Promise<Href> {
  try {
    const pending = await secureSessionStorage.getItem(key);
    if (!pending) return "/account";
    await secureSessionStorage.removeItem(key);
    const { expires, destination, userId: owner } = JSON.parse(pending);
    if (userId && owner === userId && Number.isFinite(expires) && expires > Date.now()) {
      return allowedDestination(destination.pathname, destination.params) ?? "/account";
    }
  } catch {
    // A missing or unreadable return path must not invalidate a confirmed login.
  }
  return "/account";
}
