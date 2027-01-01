import {
  ApiRequestError,
  type AiMatchAnalysisResponse,
  type FootballFixtureDetail,
} from "@goal-app/api-client";
import { beforeEach, afterEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, within } from "expo-router/testing-library";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";

import { AiMatchPanel } from "@/components/match/ai-match-panel";
import { goalApi } from "@/lib/api";
import MatchScreen from "../app/match/[fixtureId]";

const mockGetSession = jest.fn(async () => ({
  data: { session: { user: { id: "member" }, access_token: "first" } },
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }),
}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: { user: { id: "member" } } }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    getFootballFixture: jest.fn(),
    getAiMatchAnalysis: jest.fn(),
    requestAiMatchAnalysis: jest.fn(),
  },
}));
jest.mock("@/components/match/match-community-panel", () => ({ MatchCommunityPanel: () => null }));
jest.mock("@/components/match/related-news", () => ({ RelatedNews: () => null }));
const empty = { fixtureId: 42, status: null, analysis: null, updatedAt: null };
const tactical = { formation: "4-4-2", strengths: [], weaknesses: [], style: "Short passes" };
const generatedAt = "2026-12-30T12:00:00Z";
const previous: NonNullable<AiMatchAnalysisResponse["analysis"]> = {
  fixtureId: 42,
  generatedAt,
  language: "th",
  model: "test",
  promptVersion: "1",
  sourceUpdatedAt: generatedAt,
  confidence: 0.6,
  explanation: { decidingFactors: ["Possession"], whyResult: "Explanation" },
  momentum: [],
  playerRatings: [],
  summary: { headline: "Previous analysis", short: "Passing", keyMoments: [] },
  tactical: { home: tactical, away: tactical, changes: [] },
};

const routes = { index: () => <AiMatchPanel fixtureId={42} />, auth: () => <Text>LOGIN</Text> };
const read = jest.mocked(goalApi.getAiMatchAnalysis);
const request = jest.mocked(goalApi.requestAiMatchAnalysis);
const fixture = jest.mocked(goalApi.getFootballFixture);
const analysisId = "c8d66938-216c-4ccc-978c-b737fee13b50";
const matchRoutes = {
  _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
  "match/[fixtureId]": MatchScreen,
};

function match(id: number): FootballFixtureDetail {
  return {
    id,
    name: "Match",
    homeScore: null,
    awayScore: null,
    seasonId: 1,
    league: { id: 1, name: "League", imageUrl: null },
    startsAt: generatedAt,
    state: { code: "FT", name: "Finished", id: 1 },
    isLive: false,
    participants: [],
    events: [],
    formations: [],
    lengthMinutes: 90,
    lineups: [],
    momentum: [],
    resultInfo: null,
    scores: [],
    statistics: [],
  };
}

describe("AI match companion", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    fixture.mockReset().mockImplementation(async (id) => match(id));
    read.mockReset().mockResolvedValue(empty);
    request.mockReset().mockResolvedValue({ fixtureId: 42, status: "queued", quotaRemaining: 0 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it("refuses to submit match analysis under a different account", async () => {
    const screen = await renderRouter(routes);
    mockGetSession.mockResolvedValueOnce({
      data: { session: { user: { id: "second" }, access_token: "next" } },
    });
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByText(/เข้าสู่ระบบใหม่/)).toBeTruthy();
  });
  it("opens a comparison in home/away order without requesting analysis", async () => {
    const team = { id: 19, name: "United", imageUrl: null, shortCode: null, founded: null };
    fixture.mockResolvedValueOnce({
      ...match(42),
      participants: [
        { location: "away", team: { ...team, id: 22, name: "City" }, winner: null },
        { location: "home", team, winner: null },
      ],
    });
    function Compare() {
      const p = useLocalSearchParams();
      return <Text>{[p.entityType, p.leftId, p.rightId, p.language].join("/")}</Text>;
    }
    const screen = await renderRouter(
      { ...matchRoutes, compare: Compare },
      { initialUrl: "/match/42?language=en" },
    );
    await fireEvent.press(screen.getByText("Compare teams"));
    expect(screen.getByText("team/19/22/en")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  it("does not offer an empty comparison without both teams", async () => {
    const screen = await renderRouter(matchRoutes, { initialUrl: "/match/42?language=en" });
    expect(screen.queryByText("Compare teams")).toBeNull();
  });
  it.each([
    ["th", "จุดโทษ 2–3"],
    ["en", "Penalties 2–3"],
  ])("keeps shootout goals separate from the match score in %s", async (language, label) => {
    const result = {
      homeScore: 1,
      awayScore: 1,
      state: { id: 8, code: "PEN", name: "Match Finished" },
      scores: [
        { description: "PENALTY", location: "away" as const, goals: 3, teamId: 2 },
        { description: "FULLTIME", location: "home" as const, goals: 1, teamId: 1 },
        { description: "PENALTY", location: "home" as const, goals: 2, teamId: 1 },
      ],
    };
    fixture.mockResolvedValueOnce({ ...match(42), ...result });
    const screen = await renderRouter(matchRoutes, {
      initialUrl: "/match/42?language=" + language,
    });
    expect(screen.getByText("1 : 1")).toBeTruthy();
    expect(screen.getByText(label)).toBeTruthy();
  });

  it.each([
    ["en", "Awaiting result", "Last updated", "Kickoff"],
    ["th", "รออัปเดตผล", "ข้อมูลล่าสุด", "เวลาแข่งขัน"],
  ])(
    "localizes a recorded score and separates kickoff from observation in %s",
    async (language, label, updated, start) => {
      fixture.mockResolvedValueOnce({
        ...match(42),
        homeScore: 0,
        awayScore: 0,
        state: { id: 3, code: null, name: "รออัปเดตผล" },
        sourceUpdatedAt: "2026-12-31T15:56:45Z",
        startsAt: "2026-12-31T14:30:00Z",
      });
      const screen = await renderRouter(matchRoutes, {
        initialUrl: "/match/42?language=" + language,
      });
      expect(screen.getByText("0 : 0")).toBeTruthy();
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByText(new RegExp(updated + ".*22:56"))).toBeTruthy();
      expect(screen.getByText(new RegExp(start + ".*21:30"))).toBeTruthy();
      if (language === "en") expect(screen.queryByText("รออัปเดตผล")).toBeNull();
    },
  );
  it.each([
    ["th", "สกอร์ที่บันทึกไว้", "รออัปเดตผล"],
    ["en", "Saved score", "Awaiting result"],
  ])(
    "keeps the dated observation until the final score is confirmed in %s",
    async (language, label, waiting) => {
      const snapshot = {
        ...match(42),
        homeScore: 0,
        awayScore: 0,
        state: { id: 3, code: null, name: "รออัปเดตผล" },
        startsAt: "2026-12-31T14:30:00Z",
        sourceUpdatedAt: "2026-12-31T15:56:45Z",
        scoreObservedAt: "2026-12-31T15:56:45Z",
      };
      fixture
        .mockResolvedValueOnce(snapshot)
        .mockResolvedValueOnce({ ...match(42), homeScore: 1, awayScore: 0 });
      const screen = await renderRouter(matchRoutes, {
        initialUrl: "/match/42?language=" + language,
      });
      expect(screen.getByText(waiting).props.className).toContain("text-muted");
      expect(screen.getByText("0 : 0").props.className).toContain("text-foreground");
      expect(screen.getByText(new RegExp(label + ".*22:56"))).toBeTruthy();
      expect(screen.getAllByText(/22:56/)).toHaveLength(1);
      expect(screen.getByText(/21:30/)).toBeTruthy();
      await act(async () => jest.advanceTimersByTimeAsync(60_000));
      expect(screen.getByText("1 : 0").props.className).toContain("text-foreground");
      expect(screen.queryByText(/22:56/)).toBeNull();
    },
  );
  it.each(["pending", "quota", "unavailable"] as const)(
    "retries %s details for a final without requesting AI",
    async (detailIssue) => {
      const final = { ...match(42), homeScore: 1, awayScore: 0 };
      fixture.mockResolvedValueOnce({ ...final, detailIssue }).mockResolvedValueOnce({
        ...final,
        statistics: [
          { teamId: 1, typeId: 2, typeCode: "TOTAL_SHOTS", typeName: "Total Shots", value: 0 },
        ],
      });
      const screen = await renderRouter(matchRoutes, {
        initialUrl: "/match/42?language=en&tab=stats",
      });
      expect(screen.getByText("1 : 0")).toBeTruthy();
      await fireEvent.press(screen.getByText("Refresh match details"));
      expect(fixture).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Total Shots")).toBeTruthy();
      expect(screen.getByText("1 : 0")).toBeTruthy();
      expect(screen.queryByText("Refresh match details")).toBeNull();
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("keeps a stale score without a live badge after a failed refresh and restores the current clock on retry", async () => {
    const current = {
      ...match(42),
      isLive: true,
      state: { id: 2, code: "2H", name: "Second Half" },
      elapsed: 56,
      homeScore: 0,
      awayScore: 1,
    };
    fixture
      .mockResolvedValueOnce(current)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ...current, elapsed: 58 });
    const screen = await renderRouter(matchRoutes, { initialUrl: "/match/42?language=en" });
    expect(screen.getByText("56′ LIVE").props.className).toContain("text-primary");
    expect(screen.getByText("0 : 1").props.className).toMatch(/font-headline\b.*text-foreground/);
    await act(async () => jest.advanceTimersByTimeAsync(10000));
    expect(screen.queryByText(/56′ LIVE/)).toBeNull();
    expect(screen.getByText("Saved score").props.className).toContain("text-muted");
    expect(screen.getByText("0 : 1").props.className).toContain("text-foreground");
    await fireEvent.press(screen.getByText(/Could not update match details/));
    expect(screen.getByText("58′ LIVE").props.className).toContain("text-primary");
  });
  it.each([
    ["PST", "Postponed"],
    ["CANC", "Cancelled"],
  ])("hides invalid time and placeholder scores on %s", async (code, label) => {
    fixture.mockResolvedValueOnce({
      ...match(42),
      homeScore: 0,
      awayScore: 0,
      state: { id: 10, code, name: code },
    });
    const screen = await renderRouter(matchRoutes, { initialUrl: "/match/42?language=en" });
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText("No lineups available for this match.")).toBeTruthy();
    expect(screen.queryByText(/Kickoff|0 : 0/)).toBeNull();
  });
  it("does not show a score for a scheduled match and does not invent a time for TBD", async () => {
    fixture.mockResolvedValueOnce({
      ...match(42),
      homeScore: 0,
      awayScore: 0,
      state: { id: 1, code: "TBD", name: "Time TBD" },
    });
    const screen = await renderRouter(matchRoutes, { initialUrl: "/match/42?language=en" });
    expect(screen.getByText("VS")).toBeTruthy();
    expect(screen.getByText("Time to be confirmed")).toBeTruthy();
    expect(screen.queryByText(/Kickoff|0 : 0/)).toBeNull();
  });
  it("opens match statistics first from a web stats link, without duplicating or requesting analysis", async () => {
    const screen = await renderRouter(matchRoutes, {
      initialUrl: "/match/42?tab=stats&language=en&newsLanguage=th",
    });
    const headings = () =>
      screen
        .getAllByText(/Match statistics|Formations and lineups|Key events/)
        .map((node) => node.props.children);
    expect(headings()).toEqual(["Match statistics", "Key events", "Formations and lineups"]);
    await act(async () => router.setParams({ tab: "overview" }));
    expect(headings()).toEqual(["Key events", "Formations and lineups", "Match statistics"]);
    expect(request).not.toHaveBeenCalled();
  });
  it("shows lineups first only for a lineup alert and never submits AI", async () => {
    const screen = await renderRouter(matchRoutes, {
      initialUrl: "/match/42?tab=lineups&language=en",
    });
    const headings = () =>
      screen.getAllByText(/Formations and lineups|Key events/).map((node) => node.props.children);
    expect(headings()).toEqual(["Formations and lineups", "Key events"]);
    await act(async () => router.setParams({ tab: "overview" }));
    expect(headings()).toEqual(["Key events", "Formations and lineups"]);
    expect(request).not.toHaveBeenCalled();
  });
  it.each(["en", "th"])(
    "opens the league in the season of the selected match in %s",
    async (lang) => {
      function League() {
        const { leagueId, seasonId, language } = useLocalSearchParams();
        return <Text>{`League ${leagueId} · season ${seasonId} ${language ?? "th"}`}</Text>;
      }
      const screen = await renderRouter(
        { ...matchRoutes, "league/[leagueId]": League },
        { initialUrl: "/match/42?language=" + lang },
      );
      await fireEvent.press(screen.getByText("LEAGUE"));
      expect(screen.getByText("League 1 · season 1 " + lang)).toBeTruthy();
    },
  );
  it("keeps the normal layout and switches to the latest English analysis for an older AI link", async () => {
    const screen = await renderRouter(matchRoutes, { initialUrl: "/match/42" });
    const headings = () =>
      screen
        .getAllByText(/AI MATCH COMPANION|เหตุการณ์สำคัญ|Key events/)
        .map((item) => item.props.children);
    expect(headings()).toEqual(["เหตุการณ์สำคัญ", "✦ AI MATCH COMPANION"]);
    await act(async () => router.setParams({ tab: "ai", language: "en" }));
    expect(headings()).toEqual(["✦ AI MATCH COMPANION", "Key events"]);
    expect(screen.getByText("Analyze this match")).toBeTruthy();
    expect(screen.getByText("No analysis in this language yet.")).toBeTruthy();
    expect(read.mock.calls.map((args) => args[1])).toEqual([
      { language: "th" },
      { language: "en" },
    ]);
    expect(screen.queryByText(/ไม่พบบทวิเคราะห์ที่อ้างถึง/)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("shows AI momentum scores only for verified teams in minute order", async () => {
    const team = { id: 19, name: "United", imageUrl: null, shortCode: null, founded: null };
    const participants = [
      { location: "away" as const, team: { ...team, id: 22, name: "City" }, winner: null },
      { location: "home" as const, team, winner: null },
    ];
    const momentum = [
      { minute: 75, intensity: 84, teamId: 22, explanation: "Late surge" },
      { minute: 10, intensity: 0, teamId: 19, explanation: "Slow start" },
      { minute: 50, intensity: 98, teamId: 444, explanation: "Unconfirmed side" },
      { minute: 51, intensity: 44, teamId: null, explanation: "Midfield reset" },
    ];
    fixture.mockResolvedValueOnce({ ...match(42), participants });
    read.mockResolvedValueOnce({
      ...empty,
      status: "completed",
      analysis: { ...previous, language: "en", momentum },
    });
    const screen = await renderRouter(matchRoutes, { initialUrl: "/match/42?tab=ai&language=en" });
    expect(screen.getByText("10′ · United · 0/100")).toBeTruthy();
    expect(screen.getByText("75′ · City · 84/100")).toBeTruthy();
    expect(screen.getByText("Unconfirmed side")).toBeTruthy();
    expect(screen.getByText("Midfield reset")).toBeTruthy();
    expect(screen.queryByText(/98\/100|44\/100/)).toBeNull();
    const output = JSON.stringify(screen.toJSON());
    expect(output.indexOf("Slow start")).toBeLessThan(output.indexOf("Late surge"));
    expect(request).not.toHaveBeenCalled();
  });
  it("links every verified AI rating to the player in the match language", async () => {
    const lineups = Array.from({ length: 11 }, (_, i) => ({
      teamId: 7,
      playerId: 300 + i,
      playerName: "Squad player " + (i + 1),
      id: 300 + i,
      jerseyNumber: i + 1,
      positionId: null,
      formationField: null,
      formationPosition: null,
      typeId: i === 0 ? 12 : 11,
    }));
    const playerStatistics = [
      {
        playerId: 511,
        teamId: 7,
        playerName: "Verified scorer",
        jerseyNumber: null,
        minutes: 58,
        goals: 1,
        assists: 0,
        shotsOnTarget: 2,
        saves: null,
        rating: 9.2,
      },
    ];
    const playerRatings = [...lineups, ...playerStatistics].map(({ teamId, playerId }) => ({
      teamId,
      playerId,
      playerName: "AI label",
      rating: 7.5,
      reasons: ["Created a chance"],
    }));
    playerRatings.push({ ...playerRatings[0]!, playerId: 500, playerName: "Unknown player" });
    fixture.mockResolvedValueOnce({
      ...match(42),
      participants: [
        {
          location: "home" as const,
          team: { id: 7, name: "Home", shortCode: null, imageUrl: null, founded: null },
          winner: null,
        },
      ],
      lineups,
      playerStatistics,
    });
    read.mockResolvedValueOnce({
      ...empty,
      status: "completed",
      analysis: {
        ...previous,
        language: "en",
        playerRatings,
        summary: { ...previous.summary, keyMoments: ["Equalizer after the break"] },
      },
    });
    function Player() {
      const { playerId, language } = useLocalSearchParams();
      return <Text>{String(playerId) + "/" + String(language)}</Text>;
    }
    const screen = await renderRouter(
      { ...matchRoutes, "player/[playerId]": Player },
      { initialUrl: "/match/42?tab=ai&language=en" },
    );
    expect(screen.getByText("AI player ratings")).toBeTruthy();
    expect(screen.getByText(/Equalizer after the break/)).toBeTruthy();
    expect(screen.getAllByText("7.5")).toHaveLength(11);
    const ratings = within(screen.getByText("AI player ratings").parent!);
    expect(ratings.getByRole("link", { name: "Verified scorer" })).toBeTruthy();
    expect(ratings.queryByRole("link", { name: "Squad player 1" })).toBeNull();
    expect(screen.queryByText("Unknown player")).toBeNull();
    expect(screen.queryByText("Momentum timeline")).toBeNull();
    await fireEvent.press(ratings.getByRole("link", { name: "Squad player 11" }));
    expect(screen.getByText("310/en")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  it("distinguishes reading the saved analysis from generating a new one", async () => {
    read.mockReturnValueOnce(new Promise(() => undefined));
    const screen = await renderRouter(matchRoutes, {
      initialUrl: `/match/42?tab=ai&analysisId=${analysisId}`,
    });
    expect(screen.getByText("กำลังโหลดบทวิเคราะห์")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  it("opens the exact analysis before match data and drops the ID only after an accepted request", async () => {
    read.mockResolvedValueOnce({
      ...empty,
      status: "completed",
      analysis: { ...previous, language: "en" },
    });
    const screen = await renderRouter(matchRoutes, {
      initialUrl: `/match/42?tab=ai&language=en&analysisId=${analysisId}`,
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.slice(0, 2)).toEqual([42, { language: "en", analysisId }]);
    expect(
      screen.getAllByText(/Previous analysis|Key events/).map((item) => item.props.children),
    ).toEqual(["Previous analysis", "Key events"]);
    expect(request).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(new ApiRequestError("Unavailable", 503));
    await fireEvent.press(screen.getByText("Update analysis"));
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValueOnce({ ...empty, status: "queued" });
    await fireEvent.press(screen.getByText("Update analysis"));
    expect(request.mock.lastCall?.slice(0, 2)).toEqual([42, { language: "en" }]);
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => jest.advanceTimersByTimeAsync(5000));
    expect(read.mock.calls.slice(1).map((args) => args[1])).toEqual([
      { language: "en" },
      { language: "en" },
    ]);
  });
  it("offers the latest result for a missing linked analysis without submitting a new job", async () => {
    const screen = await renderRouter(matchRoutes, {
      initialUrl: `/match/42?tab=ai&analysisId=${analysisId}`,
    });
    expect(screen.getByText(/ไม่พบบทวิเคราะห์ที่อ้างถึง/)).toBeTruthy();
    expect(read.mock.calls[0]?.[1]).toEqual({ language: "th", analysisId });
    read.mockResolvedValueOnce({ ...empty, status: "completed", analysis: previous });
    await fireEvent.press(screen.getByText("ดูบทวิเคราะห์ล่าสุด"));
    expect(read.mock.lastCall?.[1]).toEqual({ language: "th" });
    expect(screen.getByText("Previous analysis")).toBeTruthy();
    expect(screen.queryByText(/ไม่พบบทวิเคราะห์ที่อ้างถึง/)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it.each(["missing", "failed"] as const)(
    "offers the latest analysis for a %s notification without spending quota",
    async (kind) => {
      if (kind === "missing") read.mockRejectedValueOnce(new ApiRequestError("gone", 404));
      else read.mockResolvedValueOnce({ ...empty, status: "failed" });
      const screen = await renderRouter(matchRoutes, {
        initialUrl: `/match/42?tab=ai&language=en&analysisId=${analysisId}`,
      });
      expect(screen.queryByText("Match no longer available.")).toBeNull();
      expect(screen.queryByText(/Try a new request/)).toBeNull();
      await fireEvent.press(screen.getByText("View latest analysis"));
      expect(read.mock.lastCall?.[1]).toEqual({ language: "en" });
      expect(screen.getByText("No analysis in this language yet.").props.className).toContain(
        "text-muted",
      );
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("checks the latest result after a lost reservation response instead of creating a second job", async () => {
    read
      .mockResolvedValueOnce({
        ...empty,
        status: "completed",
        analysis: { ...previous, language: "en" },
      })
      .mockResolvedValueOnce({
        ...empty,
        status: "completed",
        analysis: {
          ...previous,
          language: "en",
          summary: { ...previous.summary, headline: "Recovered analysis" },
        },
      });
    request.mockRejectedValueOnce(new Error("disconnected"));
    const screen = await renderRouter(matchRoutes, {
      initialUrl: `/match/42?tab=ai&language=en&analysisId=${analysisId}`,
    });
    await fireEvent.press(screen.getByText("Update analysis"));
    expect(screen.queryByText("Update analysis")).toBeNull();
    await fireEvent.press(screen.getByText(/Check again/));
    expect(read.mock.lastCall?.[1]).toEqual({ language: "en" });
    expect(screen.getByText("Recovered analysis")).toBeTruthy();
    expect(screen.queryByText(/Could not confirm/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("rechecks the same English result without posting when a deep link GET fails", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    const screen = await renderRouter(matchRoutes, {
      initialUrl: `/match/42?tab=ai&analysisId=${analysisId}&language=en`,
    });
    await fireEvent.press(screen.getByText(/Check again/));
    expect(read.mock.calls.map((args) => args[1])).toEqual([
      { language: "en", analysisId },
      { language: "en", analysisId },
    ]);
    expect(request).not.toHaveBeenCalled();
  });
  it("ignores invalid query values and never reads a new link against the previous fixture", async () => {
    const screen = await renderRouter(matchRoutes, {
      initialUrl: "/match/42?tab=ai&language=xx&analysisId=untrusted",
    });
    expect(read.mock.calls[0]?.slice(0, 2)).toEqual([42, { language: "th" }]);
    expect(screen.queryByText(/ไม่พบบทวิเคราะห์ที่อ้างถึง/)).toBeNull();
    let resolveMatch!: (value: FootballFixtureDetail) => void;
    fixture.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveMatch = resolve;
      }),
    );
    await act(async () =>
      router.setParams({ fixtureId: "43", tab: "ai", language: "en", analysisId }),
    );
    expect(fixture).toHaveBeenLastCalledWith(43);
    expect(screen.queryAllByText("เหตุการณ์สำคัญ").length).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => resolveMatch(match(43)));
    expect(read.mock.calls.map((args) => args.slice(0, 2))).toEqual([
      [42, { language: "th" }],
      [43, { language: "en", analysisId }],
    ]);
    expect(request).not.toHaveBeenCalled();
  });
  it("marks the older answer while queued and after a service failure, clearing provisional quota", async () => {
    const screen = await renderRouter(routes);
    const queued = {
      ...empty,
      analysis: previous,
      updatedAt: generatedAt,
      status: "queued" as const,
    };
    const failed = {
      ...queued,
      status: "failed" as const,
      failureReason: "service_unavailable" as const,
    };
    read.mockResolvedValueOnce(queued).mockResolvedValueOnce(failed);
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(screen.getByText(/คงเหลือ 0/)).toBeTruthy();
    expect(screen.getByText(/ผลก่อนหน้า.*30 ธ.ค. 2569/)).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(5000));
    expect(screen.getByText("Previous analysis")).toBeTruthy();
    expect(screen.getByText(/ไม่พร้อมใช้งาน.*ลองอีกครั้งภายหลัง/)).toBeTruthy();
    expect(screen.queryByText(/คงเหลือ|ตรวจสอบผลอีกครั้ง/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([401, 404, 429, 503])(
    "maps request error %i to useful feedback without exposing the API body",
    async (status) => {
      const screen = await renderRouter(routes);
      request.mockRejectedValueOnce(new ApiRequestError("PRIVATE", status));
      await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
      expect(
        screen.getByText(
          status === 401
            ? /เข้าสู่ระบบใหม่/
            : status === 404
              ? /ไม่พบการแข่งขัน/
              : status === 429
                ? /ใช้สิทธิ์.*ครบ/
                : /ไม่พร้อมใช้งาน/,
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/PRIVATE/)).toBeNull();
      if (status === 401) {
        await fireEvent.press(screen.getByText(/เข้าสู่ระบบใหม่/));
        expect(screen.getByText("LOGIN")).toBeTruthy();
      }
    },
  );
  it("bounds a hung submission without automatically repeating a request", async () => {
    request.mockReturnValueOnce(new Promise(() => undefined));
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    const signal = request.mock.lastCall?.[2]?.signal;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.getByText(/ยืนยันคำขอวิเคราะห์ไม่ได้/)).toBeTruthy();
    expect(screen.queryByText("วิเคราะห์เกมนี้")).toBeNull();
    await fireEvent.press(screen.getByText(/ตรวจสอบผลอีกครั้ง/));
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.getByText("ยังไม่มีบทวิเคราะห์ในภาษานี้")).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("distinguishes a failed job from a broken read", async () => {
    read.mockResolvedValueOnce({ ...empty, status: "failed" });
    const screen = await renderRouter(routes);
    expect(screen.getByText(/วิเคราะห์ไม่สำเร็จ/)).toBeTruthy();
    expect(screen.queryByText(/ตรวจสอบผลอีกครั้ง/)).toBeNull();
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
