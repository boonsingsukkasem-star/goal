export const defaultTimeZone = "Asia/Bangkok";

export type FixtureRangeMode = "results" | "today" | "upcoming";

export function getDateKey(date = new Date(), timeZone = defaultTimeZone): string {
  const parts = new Intl.DateTimeFormat("en", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export function getBangkokDayWindow(dateKey = getDateKey()): { from: string; to: string } {
  const from = new Date(`${dateKey}T00:00:00+07:00`);
  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + 1);
  to.setUTCMilliseconds(to.getUTCMilliseconds() - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

export type HomeFixtureFilter = "all" | "live" | "finished" | "upcoming";

export function shiftHomeDate(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T12:00:00+07:00`);
  date.setUTCDate(date.getUTCDate() + days);
  return getDateKey(date);
}

type HomeFixtureQuery = {
  from: string;
  to: string;
  limit: number;
  order: "asc";
  liveOnly?: boolean;
  includeLastKnown?: boolean;
  status?: "finished" | "upcoming";
};

export function homeFixtureQuery(
  dateKey: string,
  filter: HomeFixtureFilter,
  now = new Date(),
): HomeFixtureQuery {
  if (filter === "live" && dateKey === getDateKey(now)) {
    return { ...liveHomeQuery(now), limit: 50 };
  }
  const { from } = getBangkokDayWindow(dateKey);
  // Daily view includes the next morning, with an exclusive 06:00 Bangkok boundary.
  const endDate = shiftHomeDate(dateKey, filter === "upcoming" ? 27 : 1);
  const end = new Date(`${endDate}T${filter === "upcoming" ? "00" : "06"}:00:00+07:00`);
  return {
    from:
      filter === "upcoming" && dateKey === getDateKey(now)
        ? new Date(Math.max(Date.parse(from), now.getTime())).toISOString()
        : from,
    to: new Date(end.getTime() - 1).toISOString(),
    limit: 50,
    order: "asc" as const,
    ...(filter === "live" ? { liveOnly: true } : {}),
    ...(filter === "finished" || filter === "upcoming" ? { status: filter } : {}),
  };
}

export function liveHomeQuery(now = new Date()) {
  return {
    from: new Date(now.getTime() - 86_400_000).toISOString(),
    to: new Date(now.getTime() + 86_400_000).toISOString(),
    liveOnly: true,
    includeLastKnown: true,
    limit: 6,
    order: "asc" as const,
  };
}

type HomeFixture = {
  id: number;
  startsAt: string;
  league: { id: number };
  seasonId: number;
  stage?: { id: number } | null;
  round?: { id: number | null; name: string | null } | null;
};

export function groupHomeFixtures<T extends HomeFixture>(
  fixtures: T[],
  order: "asc" | "desc" = "asc",
) {
  const groups = new Map<
    string,
    {
      key: string;
      date: string;
      league: T["league"];
      seasonId: T["seasonId"];
      stage: T["stage"];
      round: T["round"];
      fixtures: T[];
    }
  >();
  for (const fixture of [...fixtures].sort(
    (a, b) => (order === "desc" ? -1 : 1) * (a.startsAt.localeCompare(b.startsAt) || a.id - b.id),
  )) {
    const date = getDateKey(new Date(fixture.startsAt));
    const key = `${date}:${fixture.league.id}:${fixture.seasonId}:${fixture.stage?.id ?? ""}:${fixture.round?.id ?? fixture.round?.name ?? ""}`;
    const group = groups.get(key);
    if (group) group.fixtures.push(fixture);
    else
      groups.set(key, {
        key,
        date,
        league: fixture.league,
        seasonId: fixture.seasonId,
        stage: fixture.stage,
        round: fixture.round,
        fixtures: [fixture],
      });
  }
  return [...groups.values()];
}

// Calendar and live requests can finish in either order. A confirmed end
// overrides an in-play snapshot even when both were returned by the same scan.
export function activeHomeScores<
  T extends { id: number; state: { code: string | null }; isLive: boolean },
>(
  live: readonly T[],
  calendar: readonly T[],
  liveAt?: string | null,
  calendarAt?: string | null,
): T[] {
  const byId = new Map(calendar.map((row) => [row.id, row]));
  const newer = Date.parse(calendarAt ?? "") > Date.parse(liveAt ?? "");
  return live.flatMap((row) => {
    const update = byId.get(row.id);
    if (!update) return [row];
    if (["FT", "AET", "PEN", "AWD", "WO", "CANC", "ABD", "PST"].includes(update.state.code ?? ""))
      return [];
    return [newer && update.isLive ? update : row];
  });
}
