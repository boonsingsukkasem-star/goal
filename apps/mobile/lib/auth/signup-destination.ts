import type { Href } from "expo-router";

import { leagueHref, playerHref, teamHref } from "@/lib/football-links";
import { secureSessionStorage } from "@/lib/auth/secure-storage";
import { comparisonRouteIds, footballRouteId, isUuid } from "@/lib/route-ids";

const key = "signup-destination";
const recoveryKey = "recovery-destination";
const resendKey = "resend-destination";
const lifetime = 60 * 60 * 1000;

// Keep the provider callback URL exact. Never persist or navigate to a raw URL from a deep link.
function allowedDestination(pathname: unknown, params: Record<string, unknown> = {}): Href | null {
  const en = params.language === "en";
  switch (pathname) {
    case "/community":
      return { pathname };
    case "/compare":
      return {
        pathname,
        params: {
          ...comparisonRouteIds(params),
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
      if (!fixtureId) return null;
      if (params.tab !== "ai")
        return {
          pathname,
          params: {
            fixtureId,
            ...(params.tab === "lineups" && { tab: "lineups" }),
            ...(params.language === "en" ? { language: "en" } : {}),
          },
        };
      return {
        pathname,
        params: {
          fixtureId,
          tab: "ai",
          ...(params.language === "th" || params.language === "en"
            ? { language: params.language }
            : {}),
          ...(isUuid(params.analysisId) ? { analysisId: params.analysisId } : {}),
        },
      };
    }
    case "/league/[leagueId]": {
      const leagueId = footballRouteId(params.leagueId);
      const seasonId = footballRouteId(params.seasonId);
      return leagueId ? leagueHref(leagueId, en, seasonId) : null;
    }
    case "/team/[teamId]": {
      const teamId = footballRouteId(params.teamId);
      return teamId ? teamHref(teamId, en) : null;
    }
    case "/player/[playerId]": {
      const playerId = footballRouteId(params.playerId);
      return playerId ? playerHref(playerId, en) : null;
    }
    default:
      return null;
  }
}

type Previous = { name: string; params?: object };
export function authDestination(next: unknown, previous?: Previous): Href {
  if (next === "community") return { pathname: "/community" };
  if (next == null && previous) {
    return allowedDestination(`/${previous.name}`, { ...previous.params }) ?? "/account";
  }
  return "/account";
}

async function remember(storageKey: string, owner: string | undefined, destination: Href) {
  if (!owner || destination === "/account") return;
  await secureSessionStorage.setItem(
    storageKey,
    JSON.stringify({ owner, destination, expires: Date.now() + lifetime }),
  );
}

export function rememberSignupDestination(
  userId: string | undefined,
  next: unknown,
  previous?: Previous,
) {
  return remember(key, userId, authDestination(next, previous));
}

export function rememberRecoveryDestination(email: string, next: unknown, previous?: Previous) {
  return remember(recoveryKey, email.trim().toLowerCase(), authDestination(next, previous));
}

export function rememberResendDestination(email: string, next: unknown, previous?: Previous) {
  return remember(resendKey, email.trim().toLowerCase(), authDestination(next, previous));
}

export async function clearAuthDestinations() {
  await Promise.all(
    [key, resendKey, recoveryKey].map((name) =>
      secureSessionStorage.removeItem(name).catch(() => undefined),
    ),
  );
}

async function consume(
  storageKey: string,
  account: string | undefined,
  resendEmail?: string,
): Promise<Href> {
  try {
    let pending = await secureSessionStorage.getItem(storageKey);
    if (!pending && resendEmail) {
      pending = await secureSessionStorage.getItem(resendKey);
      account = resendEmail.trim().toLowerCase();
    }
    await clearAuthDestinations();
    if (!pending) return "/account";
    const { expires, destination, owner } = JSON.parse(pending);
    if (account && owner === account && Number.isFinite(expires) && expires > Date.now()) {
      return allowedDestination(destination.pathname, destination.params) ?? "/account";
    }
  } catch {
    // A missing or unreadable return path must not invalidate a confirmed login.
  }
  return "/account";
}

export function consumeSignupDestination(userId: string | undefined, email?: string) {
  return consume(key, userId, email);
}

export function consumeRecoveryDestination(email: string | undefined) {
  return consume(recoveryKey, email?.trim().toLowerCase());
}
