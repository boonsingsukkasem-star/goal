import type { Href } from "expo-router";

import { leagueHref, playerHref, teamHref } from "@/lib/football-links";
import { feedFilters } from "@/lib/news-filters";
import { secureSessionStorage } from "@/lib/auth/secure-storage";
import { communitySection, comparisonRouteIds, footballRouteId, isUuid } from "@/lib/route-ids";

const key = "signup-destination";
const recoveryKey = "recovery-destination";
const resendKey = "resend-destination";
const lifetime = 60 * 60 * 1000;

// Keep the provider callback URL exact. Never persist or navigate to a raw URL from a deep link.
function allowedDestination(pathname: unknown, params: Record<string, unknown> = {}): Href | null {
  const en = params.language === "en";
  switch (pathname) {
    case "/account":
      return en ? { pathname, params: { language: "en" } } : "/account";
    case "/community": {
      const section = communitySection(params.section);
      return en || section
        ? { pathname, params: { ...(en && { language: "en" }), ...(section && { section }) } }
        : { pathname };
    }
    case "/compare":
      return {
        pathname,
        params: {
          ...comparisonRouteIds(params),
          entityType: params.entityType === "player" ? "player" : "team",
          language: params.language === "en" ? "en" : "th",
        },
      };
    case "/news": {
      const { mode, category } = feedFilters(params);
      return {
        pathname,
        params: {
          tab: mode,
          ...(category !== "all" && { category }),
          language: params.language === "en" ? "en" : "th",
        },
      };
    }
    case "/match/[fixtureId]": {
      const fixtureId = footballRouteId(params.fixtureId);
      if (!fixtureId) return null;
      const news =
        params.newsLanguage === "en" || params.newsLanguage === "th"
          ? { newsLanguage: params.newsLanguage }
          : {};
      if (params.tab !== "ai")
        return {
          pathname,
          params: {
            fixtureId,
            ...news,
            ...((params.tab === "lineups" ||
              params.tab === "news" ||
              params.tab === "stats" ||
              params.tab === "overview") && { tab: params.tab }),
            ...(params.language === "en" ? { language: "en" } : {}),
          },
        };
      return {
        pathname,
        params: {
          fixtureId,
          tab: "ai",
          ...news,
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
export function authDestination(
  next: unknown,
  previous?: Previous,
  language?: unknown,
  section?: unknown,
): Href {
  if (next === "account" || (next == null && !previous))
    return allowedDestination("/account", { language }) ?? "/account";
  if (next === "community")
    return allowedDestination("/community", { language, section }) ?? "/account";
  if (next == null && previous) {
    return allowedDestination(`/${previous.name}`, { ...previous.params }) ?? "/account";
  }
  return "/account";
}

async function remember(storageKey: string, owner: string | undefined, destination: Href) {
  if (!owner) return;
  await secureSessionStorage.setItem(
    storageKey,
    JSON.stringify({ owner, destination, expires: Date.now() + lifetime }),
  );
}

export function rememberSignupDestination(userId: string | undefined, destination: Href) {
  return remember(key, userId, destination);
}

export function rememberRecoveryDestination(email: string, destination: Href) {
  return remember(recoveryKey, email.trim().toLowerCase(), destination);
}

export function rememberResendDestination(email: string, destination: Href) {
  return remember(resendKey, email.trim().toLowerCase(), destination);
}

export async function clearAuthDestinations() {
  await Promise.all(
    [key, resendKey, recoveryKey].map((name) =>
      secureSessionStorage.removeItem(name).catch(() => undefined),
    ),
  );
}

function readPending(raw: string | null) {
  if (!raw) return null;
  const { owner, expires, destination } = JSON.parse(raw);
  if (typeof owner !== "string" || !owner || !Number.isFinite(expires) || expires <= Date.now())
    return null;
  const target =
    destination === "/account"
      ? destination
      : allowedDestination(destination?.pathname, destination?.params);
  return target ? { owner, destination: target } : null;
}

// A failed deep link cannot choose the action, destination or email address.
// Keep the original owner check even if a different address is typed on retry.
export async function pendingEmailRetry() {
  try {
    for (const name of [key, resendKey, recoveryKey]) {
      const raw = await secureSessionStorage.getItem(name);
      const pending = readPending(raw);
      if (!pending) continue;
      const destination = pending.destination;
      return {
        recovery: name === recoveryKey,
        en: typeof destination === "object" && destination.params?.language === "en",
        async renew() {
          if ((await secureSessionStorage.getItem(name)) === raw)
            await remember(name, pending.owner, destination);
        },
      };
    }
  } catch {
    // Storage is optional. The sign-in screen still offers both email actions.
  }
  return null;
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
    const saved = readPending(pending);
    if (account && saved?.owner === account) return saved.destination;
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
