import { describe, expect, it } from "vitest";

import { canCheer, getLatestResultQuery, getTeamForm, nextCheerBoundary } from "./index";

describe("recent team form", () => {
  const match = (id: number, code = "FT", location = "home", winner: boolean | null = null) => ({
    id,
    startsAt: new Date(id * 1000).toISOString(),
    state: { code },
    homeScore: 1,
    awayScore: 0,
    participants: [{ location, team: { id: 7 }, winner }],
  });

  it("uses the team's side and explicit shootout winners in recent-first order", () => {
    const fixtures = [
      match(1),
      match(2, "AET", "away"),
      { ...match(3), homeScore: 0 },
      { ...match(4, "PEN", "away", true), homeScore: 0 },
      match(4),
      match(5, "1H"),
      { ...match(6), awayScore: null },
      { ...match(7), participants: [] },
      { ...match(8, "PEN"), awayScore: 1 },
      match(9, "WO"),
    ];
    expect(getTeamForm(fixtures, 7)).toEqual([
      { fixtureId: 4, result: "W" },
      { fixtureId: 3, result: "D" },
      { fixtureId: 2, result: "L" },
      { fixtureId: 1, result: "W" },
    ]);
    expect(getTeamForm(fixtures, 10)).toEqual([]);
    expect(fixtures[0]?.id).toBe(1);
  });

  it("keeps the last five distinct completed games", () => {
    expect(
      getTeamForm(
        [1, 2, 3, 4, 5, 6, 7].map((id) => match(id)),
        7,
      ).map((item) => item.fixtureId),
    ).toEqual([7, 6, 5, 4, 3]);
  });
});

describe("football time windows", () => {
  it("bounds the latest completed match query to the preceding year", () => {
    const today = new Date("2026-12-30T15:00:00Z");
    expect(getLatestResultQuery(today)).toEqual({
      from: "2025-12-30T15:00:00.000Z",
      to: "2026-12-30T15:00:00.000Z",
      status: "played",
      order: "desc",
      limit: 1,
    });
    expect(today.toISOString()).toBe("2026-12-30T15:00:00.000Z");
  });

  it("moves across both inclusive SQL cheer boundaries without another re-render", () => {
    const kickoff = "2026-12-30T12:00:00Z";
    const start = Date.parse("2026-12-29T12:00:00Z");
    const end = Date.parse("2026-12-31T00:00:00Z");
    expect(nextCheerBoundary(kickoff, start - 1)).toBe(start);
    expect(canCheer(kickoff, start - 1)).toBe(false);
    expect(canCheer(kickoff, start)).toBe(true);
    expect(nextCheerBoundary(kickoff, start)).toBe(end + 1);
    expect(canCheer(kickoff, end)).toBe(true);
    expect(canCheer(kickoff, end + 1)).toBe(false);
    expect(nextCheerBoundary(kickoff, end + 1)).toBeNull();
    expect(nextCheerBoundary("invalid", start)).toBeNull();
    expect(canCheer("invalid", start)).toBe(false);
  });
});
