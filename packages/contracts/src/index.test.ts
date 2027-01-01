import { describe, expect, it } from "vitest";

import {
  apiErrorResponseSchema,
  aiMatchAnalysisContentSchema,
  matchPlayerRatings,
  aiMatchAnalysisResponseSchema,
  aiComparisonResponseSchema,
  cursorPageSchema,
  deleteAccountRequestSchema,
  footballFixtureDetailSchema,
  footballPlayerProfileSchema,
  footballCatalogResponseSchema,
  fanHeatmapResponseSchema,
  isRollingNewsUrl,
  notificationPreferencesSchema,
  userProfileSchema,
} from "./index";

describe("API contracts", () => {
  it("distinguishes changing news feeds from individual articles", () => {
    for (const path of [
      "/football/live-blog/123/old-slug",
      "/news-wire?ref=42",
      "/transfer-centre",
      "/sport/Live/football",
      "/football/%6civeblog/123",
    ])
      expect(isRollingNewsUrl("https://example.com" + path)).toBe(true);
    expect(isRollingNewsUrl("https://example.com/news/123/live-match-report")).toBe(false);
    expect(isRollingNewsUrl("https://example.com/news/123?section=live")).toBe(false);
    expect(isRollingNewsUrl("not a URL")).toBe(false);
  });

  it("accepts the standard error envelope", () => {
    expect(
      apiErrorResponseSchema.parse({
        error: {
          code: "NOT_FOUND",
          message: "Resource not found",
          requestId: "0198b135-d9d0-7000-8000-000000000001",
        },
      }).error.code,
    ).toBe("NOT_FOUND");
  });

  it("uses nullable cursors to mark the final page", () => {
    expect(cursorPageSchema.parse({ nextCursor: null })).toEqual({ nextCursor: null });
  });
});

describe("AI match contracts", () => {
  it("permits only safe AI failure categories in public and owner reads", () => {
    for (const [schema, response] of [
      [aiMatchAnalysisResponseSchema, { fixtureId: 1, analysis: null }],
      [
        aiComparisonResponseSchema,
        {
          comparisonId: "0198b135-d9d0-7000-8000-000000000001",
          entityType: "team",
          leftId: 1,
          rightId: 2,
          language: "th",
          result: null,
        },
      ],
    ] as const) {
      const failed = { ...response, status: "failed", updatedAt: "2026-12-31T01:00:00.000Z" };
      expect(schema.parse({ ...failed, failureReason: "service_unavailable" })).toMatchObject({
        failureReason: "service_unavailable",
      });
      expect(schema.safeParse({ ...failed, failureReason: "private-provider-text" }).success).toBe(
        false,
      );
      expect(schema.safeParse(failed).success).toBe(true);
    }
  });
  it("rejects ratings and momentum outside explainable bounds", () => {
    const base = {
      confidence: 0.7,
      explanation: { decidingFactors: ["Goal at 23 minutes"], whyResult: "More clinical." },
      momentum: [{ explanation: "Goal changed pressure", intensity: 80, minute: 23, teamId: 101 }],
      playerRatings: [
        { playerId: 301, playerName: "A Player", rating: 8.2, reasons: ["Scored"], teamId: 101 },
      ],
      summary: { headline: "Home ahead", keyMoments: ["23' goal"], short: "A narrow lead." },
      tactical: {
        away: { formation: "4-4-2", strengths: [], style: "Compact", weaknesses: [] },
        changes: [],
        home: { formation: "4-3-3", strengths: ["Width"], style: "Direct", weaknesses: [] },
      },
    };
    expect(aiMatchAnalysisContentSchema.parse(base).confidence).toBe(0.7);
    expect(() =>
      aiMatchAnalysisContentSchema.parse({
        ...base,
        playerRatings: [{ ...base.playerRatings[0], rating: 11 }],
      }),
    ).toThrow();
  });
});

describe("core football contracts", () => {
  it("distinguishes known zero stats from missing evidence in player history", () => {
    const entry = {
      fixtureId: 1,
      fixtureName: "A v B",
      startsAt: "2026-08-16T12:00:00.000Z",
      teamId: 2,
      teamName: "Visitors",
      jerseyNumber: null,
      minutes: 0,
      goals: 0,
      assists: null,
      rating: null,
      participation: "unused",
    };
    const schema = footballPlayerProfileSchema.shape.recentFixtures.element;
    expect(schema.parse(entry)).toEqual(entry);
    expect(schema.safeParse({ ...entry, minutes: -1 }).success).toBe(false);
    expect(schema.safeParse({ ...entry, rating: 11 }).success).toBe(false);
  });

  it("retains continuation and category coverage in Explore responses", () => {
    const page = {
      data: [],
      query: null,
      generatedAt: new Date().toISOString(),
      nextCursor: "next",
      message: "ข้อมูลบางส่วน",
      unavailableTypes: ["player"],
    };
    expect(footballCatalogResponseSchema.parse(page)).toEqual(page);
  });

  it("requires canonical match details independent from provider payloads", () => {
    const match = footballFixtureDetailSchema.parse({
      awayScore: 1,
      events: [],
      formations: [],
      homeScore: 2,
      id: 19424997,
      isLive: false,
      league: { id: 501, imageUrl: null, name: "Premiership" },
      lengthMinutes: 90,
      lineups: [],
      name: "Home vs Away",
      participants: [],
      resultInfo: "Home won after full-time.",
      scores: [],
      seasonId: 19735,
      startsAt: "2026-08-16T12:00:00.000Z",
      state: { code: "FT", id: 5, name: "Finished" },
    });
    expect(match.homeScore).toBe(2);
  });
});

describe("authentication contracts", () => {
  it("accepts a user-owned profile", () => {
    expect(
      userProfileSchema.parse({
        avatarUrl: null,
        createdAt: "2026-08-16T04:00:00.000Z",
        displayName: "Arty",
        email: "arty@example.com",
        id: "cb0462e0-bd23-4e9d-a31b-c086f59c6216",
        locale: "th-TH",
        providers: ["email", "apple"],
        timezone: "Asia/Bangkok",
        updatedAt: "2026-08-16T04:00:00.000Z",
      }),
    ).toMatchObject({ displayName: "Arty", providers: ["email", "apple"] });
  });

  it("requires an explicit destructive-action confirmation", () => {
    expect(() => deleteAccountRequestSchema.parse({ confirmation: "yes" })).toThrow();
    expect(deleteAccountRequestSchema.parse({ confirmation: "DELETE" })).toEqual({
      confirmation: "DELETE",
    });
  });
});

describe("community and notification contracts", () => {
  it("keeps fan identity private and validates aggregate percentages", () => {
    expect(
      fanHeatmapResponseSchema.parse({
        fixtureId: 42,
        teams: [
          { percentage: 60, supporters: 6, teamId: 101 },
          { percentage: 40, supporters: 4, teamId: 102 },
        ],
        totalSupporters: 10,
        updatedAt: "2026-08-16T04:00:00.000Z",
      }).teams[0],
    ).not.toHaveProperty("userId");
  });

  it("requires valid quiet-hour clocks", () => {
    const preferences = {
      aiContext: true,
      allowLiveDuringQuietHours: false,
      goal: true,
      halftimeFulltime: true,
      kickoffReminder: true,
      lineup: true,
      newsBreaking: true,
      quietHoursEnabled: true,
      quietHoursEnd: "07:00",
      quietHoursStart: "23:00",
      redCard: true,
      substitution: false,
      timezone: "Asia/Bangkok",
      trendingNews: false,
      yellowCard: false,
    };
    expect(notificationPreferencesSchema.parse(preferences).quietHoursStart).toBe("23:00");
    expect(() =>
      notificationPreferencesSchema.parse({ ...preferences, quietHoursStart: "25:00" }),
    ).toThrow();
  });
});

it("uses the lineup's team and canonical name, falls back to events, and excludes invented and duplicate ratings", () => {
  const rating = {
    teamId: 10,
    playerId: 1,
    playerName: "AI name",
    rating: 7,
    reasons: ["Two shots"],
  };
  const ratings = matchPlayerRatings(
    {
      participants: [{ team: { id: 10 } }, { team: { id: 20 } }],
      state: { code: "FT" },
      lineups: [{ teamId: 10, playerId: 1, playerName: "Player One", typeId: 11 }],
      events: [
        {
          typeCode: "GOAL",
          typeName: "Normal Goal",
          teamId: 10,
          playerId: 1,
          playerName: "P. One",
          relatedPlayerId: 2,
          relatedPlayerName: "Player Two",
        },
        {
          typeCode: "GOAL",
          typeName: "Normal Goal",
          teamId: 20,
          playerId: 1,
          playerName: "Wrong team",
          relatedPlayerId: null,
          relatedPlayerName: null,
        },
        {
          typeCode: "GOAL",
          typeName: "Normal Goal",
          teamId: 10,
          playerId: 3,
          playerName: "Player Three",
          relatedPlayerId: null,
          relatedPlayerName: null,
        },
      ],
    },
    [
      rating,
      { ...rating, rating: 9 },
      { ...rating, playerId: 2 },
      { ...rating, playerId: 3 },
      { ...rating, teamId: 20 },
      { ...rating, playerId: 99 },
    ],
  );
  expect(ratings).toEqual([
    { ...rating, playerName: "Player One" },
    { ...rating, playerId: 2, playerName: "Player Two" },
    { ...rating, playerId: 3, playerName: "Player Three" },
  ]);
  expect(
    matchPlayerRatings({ state: { code: "FT" }, participants: [], lineups: [], events: [] }, [
      rating,
    ]),
  ).toEqual([]);
});

it("requires playing evidence for reserves and stats-only players, with the right club and match state", () => {
  const lineup = (playerId: number) => ({
    teamId: 10,
    playerId,
    playerName: "Squad " + playerId,
    typeId: 12,
  });
  const stats = (playerId: number) => ({
    teamId: 10,
    playerId,
    playerName: "Stats " + playerId,
    jerseyNumber: null,
    minutes: 34,
    goals: null,
    assists: 0,
    shotsOnTarget: 1,
    saves: null,
    rating: 8.1,
  });
  const event = {
    playerId: 1,
    playerName: "Reserve",
    teamId: 10,
    relatedPlayerId: null,
    relatedPlayerName: null,
  };
  const fixture = {
    state: { code: "FT" },
    participants: [{ team: { id: 10 } }, { team: { id: 20 } }],
    lineups: [lineup(1), lineup(2), lineup(3), lineup(4), { ...lineup(11), typeId: 11 }],
    events: [
      { ...event, typeCode: "YELLOWCARD", typeName: "Yellow Card" },
      {
        ...event,
        typeCode: "SUBSTITUTION",
        typeName: "Substitution 1",
        playerId: 11,
        relatedPlayerId: 2,
        relatedPlayerName: "Incoming",
      },
      { ...event, typeCode: "GOAL", typeName: "Own Goal", playerId: 5 },
    ],
    playerStatistics: [
      stats(3),
      { ...stats(4), teamId: 20 },
      stats(6),
      { ...stats(7), minutes: 0, shotsOnTarget: null },
      { ...stats(8), teamId: 99 },
      { ...stats(9), minutes: null, saves: 1, shotsOnTarget: null },
      stats(10),
      { ...stats(10), teamId: 20 },
    ],
  };
  const ratings = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((playerId) => ({
    playerId,
    teamId: playerId === 4 ? 20 : playerId === 8 ? 99 : 10,
    playerName: "AI",
    rating: 7,
    reasons: ["Play"],
  }));
  expect(matchPlayerRatings(fixture, ratings).map((p) => p.playerName)).toEqual([
    "Squad 2",
    "Squad 3",
    "Stats 6",
    "Stats 9",
    "Squad 11",
  ]);
  for (const code of ["NS", "TBD", "PST", "CANC", "AWD", "WO"]) {
    expect(matchPlayerRatings({ ...fixture, state: { code } }, ratings)).toEqual([]);
  }
});
