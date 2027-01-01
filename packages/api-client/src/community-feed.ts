import type { memberRequest } from "./member-read";
import { watchVisibleData } from "./watch-visible-data";
import type {
  FavoritesResponse,
  PersonalizedFeedResponse,
  MatchFollowsResponse,
} from "./generated/models";

type Feed = PersonalizedFeedResponse["data"];

export type ScoreSection = "feed" | "follows";

// Independently retain the last good section if just one endpoint fails.
export function watchCommunityScores(
  active: boolean,
  api: {
    listMyMatchFollows: (options: RequestInit) => Promise<MatchFollowsResponse>;
    getPersonalizedFootballFeed: (
      params: { limit: number },
      options: RequestInit,
    ) => Promise<PersonalizedFeedResponse>;
  },
  ownerRequest: (signal: AbortSignal) => ReturnType<typeof memberRequest>,
  setFollows: (rows: MatchFollowsResponse["data"]) => void,
  setFeed: (rows: Feed) => void,
  settled: (section: ScoreSection, failed: boolean) => void,
) {
  const follows = watchVisibleData(
    active,
    async (signal) => api.listMyMatchFollows(await ownerRequest(signal)),
    (page) => {
      setFollows(page.data);
      settled("follows", false);
    },
    () => settled("follows", true),
    60_000,
  );
  const feed = watchVisibleData(
    active,
    async (signal) => api.getPersonalizedFootballFeed({ limit: 20 }, await ownerRequest(signal)),
    (page) => {
      setFeed(page.data);
      settled("feed", false);
    },
    () => settled("feed", true),
    60_000,
  );
  return {
    async refresh() {
      await Promise.all([follows.refresh(), feed.refresh()]);
    },
    setActive(visible: boolean) {
      follows.setActive(visible);
      feed.setActive(visible);
    },
    stop() {
      follows.stop();
      feed.stop();
    },
  };
}

export const feedReasonLabels = {
  favorite_team: { th: "ทีมโปรด", en: "Favorite team" },
  favorite_player: { th: "นักเตะโปรด", en: "Favorite player" },
  favorite_league: { th: "ลีกโปรด", en: "Favorite league" },
  followed_match: { th: "แมตช์ที่ติดตาม", en: "Followed match" },
} satisfies Record<Feed[number]["reasons"][number], Record<"th" | "en", string>>;

export function communityMatchName(fixture: Feed[number]["fixture"]) {
  const home = fixture.participants.find((row) => row.location === "home")?.team.name;
  const away = fixture.participants.find((row) => row.location === "away")?.team.name;
  return home && away
    ? home + " vs " + away
    : fixture.name || [home, away].filter(Boolean).join(" vs ");
}

type Favorite = Pick<FavoritesResponse["data"][number], "entityId" | "entityType">;

// A match can qualify several ways. Drop only the invalidated reason while
// waiting for the next authoritative page, including when a refresh fails.
export function feedAfterRemoval(
  feed: Feed,
  removed: Favorite | { fixtureId: number },
  favorites: Favorite[] = [],
): Feed {
  return feed.flatMap((item) => {
    const { fixture } = item;
    const playerIds =
      "entityType" in removed && removed.entityType === "player"
        ? item.favoritePlayerIds?.filter((id) => id !== removed.entityId)
        : item.favoritePlayerIds;
    const reasons = item.reasons.filter((reason) => {
      if ("fixtureId" in removed)
        return reason !== "followed_match" || fixture.id !== removed.fixtureId;
      if (reason !== "favorite_" + removed.entityType) return true;
      if (removed.entityType === "league") return removed.entityId !== fixture.league.id;
      if (removed.entityType === "player") return Boolean(playerIds?.length);
      return (
        !fixture.participants.some((row) => row.team.id === removed.entityId) ||
        favorites.some(
          (favorite) =>
            favorite.entityType === "team" &&
            favorite.entityId !== removed.entityId &&
            fixture.participants.some((row) => row.team.id === favorite.entityId),
        )
      );
    });
    return reasons.length ? [{ ...item, reasons, favoritePlayerIds: playerIds }] : [];
  });
}
