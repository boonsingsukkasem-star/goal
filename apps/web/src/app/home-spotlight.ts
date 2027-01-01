import type {
  FootballFixturePage,
  FootballFixturePageDataItem,
  ListFootballFixturesParams,
} from "@goal-app/api-client";
import { homeFixtureQuery } from "@goal-app/config";
import { isFixtureFinished, isFixtureUpcoming } from "@/lib/fixture-status";

type Fixture = FootballFixturePageDataItem;

export function nextKickoff(fixtures: Fixture[], now: number) {
  return fixtures.find((f) => isFixtureUpcoming(f) && Date.parse(f.startsAt) >= now);
}

export function featuredMatch(live: Fixture[], fixtures: Fixture[], now: number, extra?: Fixture) {
  const current = live.find((f) => f.isLive && !f.scoreObservedAt);
  if (current) return current;
  const upcoming = nextKickoff(fixtures, now);
  if (upcoming) return upcoming;
  if (extra && !fixtures.some((f) => f.id === extra.id) && nextKickoff([extra], now)) return extra;
  return (
    fixtures.findLast((f) => isFixtureFinished(f) && f.homeScore != null && f.awayScore != null) ??
    live.find((f) => f.scoreObservedAt) ??
    fixtures.find((f) => f.scoreObservedAt)
  );
}

// The first 50 games can all be over. Filter before pagination and keep the
// same 06:00 Bangkok cutoff as the daily board, not the multi-week schedule.
export async function findNextKickoff(
  day: string,
  now: number,
  read: (query: ListFootballFixturesParams) => Promise<FootballFixturePage>,
) {
  const { to } = homeFixtureQuery(day, "all");
  const page = await read({
    from: new Date(now).toISOString(),
    to,
    status: "upcoming",
    order: "asc",
    limit: 1,
  });
  const row = nextKickoff(page.data, now);
  return row && Date.parse(row.startsAt) <= Date.parse(to) ? row : undefined;
}
