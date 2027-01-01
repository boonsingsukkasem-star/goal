import { describe, expect, it } from "vitest";

import {
  lineupGroups,
  playerStatsLabel,
  calendarLiveExpiry,
  activeHomeScores,
  communityMatchInfo,
  favoriteLabel,
  teamContext,
  leagueLabel,
  canCheer,
  getLatestResultQuery,
  getTeamForm,
  getLeagueForm,
  matchEventText,
  nextCheerBoundary,
  recentMatchScore,
  shootoutLabel,
} from "./index";

it("never extends the previous live window when appending fixtures", () => {
  const now = Date.parse("2026-12-31T10:00:00Z");
  const page = { data: [{ isLive: true }], feed: { liveUpdatedAt: "2026-12-31T09:53:00Z" } };
  const first = calendarLiveExpiry(page, null, now);
  expect(first).toBe(now + 180000);
  expect(
    calendarLiveExpiry(
      { ...page, feed: { liveUpdatedAt: new Date(now).toISOString() } },
      first,
      now,
    ),
  ).toBe(first);
  expect(calendarLiveExpiry({ data: [{ isLive: false }] }, first, now)).toBe(first);
  expect(calendarLiveExpiry(page, 0, now)).toBe(0);
  expect(calendarLiveExpiry({ data: [] }, null, now)).toBeNull();
  expect(calendarLiveExpiry({ ...page, feed: null }, null, now)).toBe(0);
  expect(calendarLiveExpiry(page, null, now + 180000)).toBe(0);
  expect(calendarLiveExpiry({ ...page, feed: { liveUpdatedAt: null } }, null, now)).toBe(0);
  expect(calendarLiveExpiry({ ...page, feed: { liveUpdatedAt: "invalid" } }, null, now)).toBe(0);
  expect(
    calendarLiveExpiry({ ...page, feed: { ...page.feed, issueCode: "quota" } }, null, now),
  ).toBe(0);
});

it("keeps older favorites readable and identifies missing entries without a live profile", () => {
  const player = { entityType: "player" as const, entityId: 44, name: "Alex" };
  expect(favoriteLabel({ ...player, recentSquad: "Fulham" }, true)).toBe(
    "Alex · Last recorded squad · Fulham",
  );
  expect(favoriteLabel({ ...player, recentSquad: "Fulham", birthYear: 1999 }, false)).toBe(
    "Alex · เกิดปี 1999 · มีชื่อล่าสุดกับ Fulham",
  );
  expect(favoriteLabel(player, true)).toBe("Alex");
  expect(favoriteLabel({ ...player, birthYear: 1999 }, false)).toBe("Alex · เกิดปี 1999");
  expect(favoriteLabel({ ...player, unavailable: true }, false)).toBe("นักเตะ #44 · ไม่มีโปรไฟล์");
});

it("distinguishes a club country from its latest recorded league", () => {
  const recentLeague = { name: "Premier League", country: "England" };
  expect(leagueLabel(recentLeague)).toBe("Premier League · England");
  expect(leagueLabel({ name: "Cup" })).toBe("Cup");
  expect(teamContext({ country: "Wales", recentLeague }, true)).toBe("Wales");
  expect(teamContext({ recentLeague }, false)).toBe("ลีกล่าสุด · Premier League · England");
  expect(teamContext({ recentLeague }, true)).toBe("Recent league · Premier League · England");
  expect(teamContext({}, false)).toBe("");
});

describe("shootout result", () => {
  const fixture = {
    state: { code: "PEN" },
    participants: [{ team: { name: "United" }, winner: true, location: "away" }],
    scores: [
      { description: "PENALTY", location: "away", goals: 3 },
      { description: "PENALTY", location: "home", goals: 0 },
    ],
  };

  it("preserves zero and shows only finished shootouts", () => {
    expect(shootoutLabel(fixture, false)).toBe("จุดโทษ 0–3");
    for (const code of ["P", "FT", "AET", null])
      expect(shootoutLabel({ ...fixture, state: { code } }, true)).toBeNull();
  });
  it("uses confirmed summary scores on lists, and only reports the winner without a pair", () => {
    const summary = {
      state: fixture.state,
      participants: fixture.participants,
      shootout: { home: 0, away: 3 },
      isLive: false,
      startsAt: "2026-12-01T00:00:00Z",
      homeScore: 1,
      awayScore: 1,
    };
    expect(shootoutLabel(summary, false)).toBe("จุดโทษ 0–3");
    expect(recentMatchScore(summary, true)).toBe("1–1 · Penalties 0–3");
    expect(recentMatchScore({ ...summary, shootout: undefined, participants: [] }, false)).toBe(
      "1–1 · PEN",
    );
    expect(communityMatchInfo(summary, true)).toMatchObject({
      score: "1 : 1",
      status: expect.stringContaining("Penalties 0–3"),
    });
    expect(shootoutLabel({ ...summary, shootout: undefined }, true)).toBe(
      "United won on penalties",
    );
    expect(shootoutLabel({ ...summary, shootout: { home: 4, away: 3 } }, false)).toBeNull();
    expect(shootoutLabel({ ...summary, state: { code: "P" } }, true)).toBeNull();
  });

  it("uses only the confirmed winner when scores are incomplete", () => {
    const partial = { ...fixture, scores: fixture.scores.slice(0, 1) };
    expect(shootoutLabel(partial, true)).toBe("United won on penalties");
    expect(shootoutLabel(partial, false)).toBe("United ชนะจุดโทษ");
    expect(shootoutLabel({ ...partial, participants: [] }, false)).toBeNull();
    const participants = [{ team: { name: "City" }, winner: true, location: "home" }];
    expect(shootoutLabel({ ...fixture, participants }, true)).toBeNull();
  });
});

describe("match event scores", () => {
  const teams = [{ team: { id: 7, name: "United" } }];
  const goal = {
    typeId: 1,
    typeName: "Penalty",
    playerName: "A",
    teamId: 7,
    result: "2-1",
    info: null,
  };

  it("shows a confirmed in-game penalty score and leaves missing scores blank", () => {
    expect(matchEventText(goal, teams).detail).toBe("จุดโทษ · United · 2-1");
    expect(matchEventText({ ...goal, result: null }, teams, true).detail).toBe("Penalty · United");
  });

  it("keeps shootout attempts separate from the match score in both languages", () => {
    const kick = { ...goal, info: "Penalty Shootout" };
    expect(matchEventText(kick, teams).detail).toBe("ดวลจุดโทษเข้า · United");
    expect(matchEventText(kick, teams, true).detail).toBe("Shootout scored · United");
    const miss = { ...kick, typeName: "Missed Penalty", info: "Penalty shoot-out" };
    expect(matchEventText(miss, teams).detail).toBe("ดวลจุดโทษไม่เข้า · United");
    expect(matchEventText(miss, teams, true).detail).toBe("Shootout missed · United");
  });
});

describe("followed match status", () => {
  const match = {
    startsAt: "2026-12-31T17:00:00Z",
    isLive: false,
    homeScore: 0,
    awayScore: 0,
    state: { code: "FT" },
  };
  it.each(["PST", "TBD", "CANC"])(
    "omits an unconfirmed kickoff and placeholder zeroes for %s",
    (code) => {
      const info = communityMatchInfo({ ...match, state: { code } }, true);
      expect(info.status).not.toContain("00:00");
      expect(info.score).toBeNull();
    },
  );
  it("removes the live indication from a cached match on network failure", () => {
    const live = { ...match, isLive: true, state: { code: "HT" } };
    expect(communityMatchInfo(live, true).status).toContain("LIVE · Half-time");
    expect(communityMatchInfo(live, true, true)).toEqual({
      status: "Saved score",
      score: "0 : 0",
      scoreTone: "saved",
    });
    expect(communityMatchInfo(match, true, true).scoreTone).toBe("confirmed");
    expect(communityMatchInfo(live, true).scoreTone).toBe("live");
    expect(communityMatchInfo({ ...live, awayScore: null }, false, true)).toEqual({
      status: "รออัปเดตผล",
      score: null,
      scoreTone: "saved",
    });
  });
});

it("uses only valid saved finals, keeps penalty winners and orders teams by name rather than ranking", () => {
  const game = {
    id: 7,
    startsAt: "2026-09-10T09:00:00Z",
    state: { code: "PEN" },
    homeScore: 2,
    awayScore: 2,
    participants: [
      { team: { id: 5, name: "Zulu" }, location: "home", winner: true },
      { team: { id: 6, name: "Alpha" }, location: "away", winner: false },
    ],
  };
  const form = getLeagueForm([
    game,
    game,
    { ...game, id: 8, homeScore: null },
    { ...game, id: 9, state: { code: "1H" } },
    { ...game, id: 10, participants: [game.participants[0]!] },
    { ...game, id: 11, participants: game.participants.map((p) => ({ ...p, winner: null })) },
  ]);
  expect(
    form.map((row) => [row.team.name, row.results.map((item) => [item.fixtureId, item.result])]),
  ).toEqual([
    ["Alpha", [[7, "L"]]],
    ["Zulu", [[7, "W"]]],
  ]);
});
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

  it.each([true, false])("skips contradictory shootout winners (%s)", (winner) => {
    const row = match(8, "PEN", "home", winner);
    row.participants.push({ location: "away", team: { id: 8 }, winner });
    expect(getTeamForm([row], 7)).toEqual([]);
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

it("removes only games whose calendar status supersedes the live snapshot", () => {
  const rows = Array.from({ length: 10 }, (_, id) => ({
    id,
    score: id,
    state: { code: "1H" },
    isLive: true,
  }));
  const calendar = ["FT", "AET", "PEN", "AWD", "WO", "CANC", "ABD", "PST", null].map(
    (code, id) => ({ id, state: { code }, isLive: false, score: 0 }),
  );
  expect(activeHomeScores(rows, calendar)).toEqual(rows.slice(8));
  const second = { ...rows[0]!, state: { code: "2H" }, score: 3 };
  expect(activeHomeScores(rows, [second], "2027-01-01T02:00Z", "2027-01-01T02:01Z")[0]).toEqual(
    second,
  );
  expect(activeHomeScores(rows, [second], "2027-01-01T02:02Z", "2027-01-01T02:01Z")[0]).toEqual(
    rows[0],
  );
});

it("joins squad and performance by team and player, preserving starters, bench and stats-only rows", () => {
  const player = {
    teamId: 1,
    playerId: 8,
    typeId: 11,
    jerseyNumber: 10,
    playerName: "Starter",
    formationPosition: 3,
    formationField: "2:1",
  };
  const stats = {
    teamId: 1,
    playerId: 8,
    playerName: "Provider",
    minutes: 74,
    rating: 7.42,
    jerseyNumber: 18,
    goals: 0,
    assists: 1,
    shotsOnTarget: 2,
    saves: 0,
  };
  const fixture = {
    lineups: [{ ...player, playerId: 9, typeId: 12, playerName: "Reserve" }, player],
    playerStatistics: [
      { ...stats, teamId: 2, rating: 8.7 },
      stats,
      { ...stats, playerId: 17, playerName: "Additional", rating: null, goals: null, saves: 3 },
    ],
  };
  const groups = lineupGroups(fixture, 1, true);
  expect(groups.map((group) => group.title)).toEqual([
    "Starting XI",
    "Substitutes",
    "Other players",
  ]);
  expect(groups[0]?.players[0]).toMatchObject({
    playerName: "Starter",
    jerseyNumber: 10,
    rating: 7.42,
    summary: "74 min · 1 assist · 2 shots on target",
  });
  expect(groups[1]?.players[0]).toMatchObject({ playerName: "Reserve", rating: null, summary: "" });
  expect(groups[2]?.players[0]).toMatchObject({
    playerName: "Additional",
    rating: null,
    summary: "74 min · 1 assist · 2 shots on target · 3 saves",
  });
  expect(lineupGroups(fixture, 1, false)[0]?.players[0]?.summary).toBe(
    "74 นาที · 1 แอสซิสต์ · ยิงตรงกรอบ 2 ครั้ง",
  );
  expect(lineupGroups({ lineups: [] }, 1, false)).toEqual([]);
});

it("timestamps player data only when a more recent score was observed", () => {
  const fixture = {
    playerStatistics: [
      {
        teamId: 1,
        playerId: 8,
        playerName: "A",
        jerseyNumber: 7,
        minutes: 10,
        rating: 0,
        goals: 0,
        assists: 0,
        shotsOnTarget: null,
        saves: null,
      },
    ],
    dataStatus: { players: { state: "available", checkedAt: "2026-12-31T15:54:00.000Z" } },
    sourceUpdatedAt: "2026-12-31T16:20:00.000Z",
  };
  expect(playerStatsLabel(fixture, true)).toMatch(/API-Football.*22:54.*ICT/);
  expect(playerStatsLabel({ ...fixture, sourceUpdatedAt: "2026-12-31T15:54:58.000Z" }, true)).toBe(
    "Player stats · API-Football",
  );
  expect(playerStatsLabel({ dataStatus: { players: { state: "error" } } }, false)).toBe(
    "โหลดสถิตินักเตะไม่ได้ชั่วคราว",
  );
  expect(lineupGroups({ ...fixture, lineups: [] }, 1, true)[0]?.players[0]?.rating).toBe(0);
});
