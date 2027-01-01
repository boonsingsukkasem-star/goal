import type { FootballFixtureDetail } from "@goal-app/api-client";
import { describe, expect, it } from "@jest/globals";
import { useLocalSearchParams } from "expo-router";
import { fireEvent, renderRouter } from "expo-router/testing-library";
import { Text } from "react-native";

import { MatchData } from "@/components/match/match-data";

const fixture: FootballFixtureDetail = {
  id: 1,
  name: "A vs B",
  isLive: false,
  seasonId: 123,
  startsAt: "2026-12-30T00:00:00Z",
  league: { id: 2, name: "League", imageUrl: null },
  state: { id: 5, name: "Finished", code: "FT" },
  homeScore: 1,
  awayScore: 0,
  participants: [],
  lengthMinutes: 90,
  resultInfo: null,
  events: [
    {
      id: 1,
      minute: 23,
      extraMinute: null,
      typeCode: "GOAL",
      typeId: 1,
      typeName: "Goal",
      result: null,
      info: null,
      teamId: null,
      playerId: 65,
      playerName: "A. Smith",
      relatedPlayerId: 78,
      relatedPlayerName: "J. Doe",
    },
  ],
  lineups: [],
  formations: [],
  scores: [],
  statistics: [],
  momentum: [],
  dataStatus: { statistics: { state: "error" }, lineups: { state: "unsupported" } },
};
function Details() {
  return <MatchData fixture={fixture} />;
}
function Player() {
  const { playerId } = useLocalSearchParams();
  return <Text>Player {playerId}</Text>;
}
const routes = { index: Details, "player/[playerId]": Player };
describe("match data", () => {
  it("groups both xG aliases while separating other metrics and identifying momentum", async () => {
    const team = { id: 19, name: "United", imageUrl: null, shortCode: null, founded: null };
    const participants = [
      { location: "away" as const, team: { ...team, id: 22, name: "City" }, winner: null },
      { location: "home" as const, team, winner: null },
    ];
    const statistics = [
      {
        teamId: 19,
        typeId: 4,
        typeCode: "EXPECTED_GOALS_AGAINST",
        typeName: "Expected goals against",
        value: "1.09",
      },
      { teamId: 22, typeId: 2, typeCode: "XG", typeName: "xG", value: "1.80" },
      { teamId: 19, typeId: 3, typeCode: "EXPECTED_GOALS", typeName: "Expected Goals", value: 0 },
    ];
    const point = { id: 1, teamId: 22, minute: 45, extraMinute: 1, periodId: 1, value: 62 };
    const momentum = [point, { ...point, id: 2, teamId: 333, value: 77 }];
    const detail = { ...fixture, participants, statistics, momentum };
    const screen = await renderRouter({ index: () => <MatchData en fixture={detail} /> });
    expect(screen.getByText("xG")).toBeTruthy();
    expect(screen.getByText("1.80")).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText("Expected goals against")).toBeTruthy();
    expect(screen.getByText("62/100")).toBeTruthy();
    expect(screen.queryByText("Team 333")).toBeNull();
  });
  it("dates the event snapshot separately from the updated score in English", async () => {
    const screen = await renderRouter({
      ...routes,
      index: () => (
        <MatchData
          en
          fixture={{
            ...fixture,
            sourceUpdatedAt: "2026-12-31T16:56:56Z",
            dataStatus: { events: { state: "available", checkedAt: "2026-12-31T15:56:45Z" } },
          }}
        />
      ),
    });
    expect(screen.getByText(/Events checked.*22:56.*ICT/)).toBeTruthy();
  });
  it.each([false, true])(
    "labels the event with its team and avoids duplicating a missing player's event (en=%s)",
    async (en) => {
      const goal = { ...fixture.events[0]!, typeName: "Normal Goal", teamId: 8, result: "1-0" };
      const screen = await renderRouter({
        index: () => (
          <MatchData
            en={en}
            fixture={{
              ...fixture,
              participants: [
                {
                  team: { id: 8, name: "United", founded: null, shortCode: null, imageUrl: null },
                  location: "home",
                  winner: null,
                },
              ],
              events: [
                goal,
                {
                  ...goal,
                  id: 2,
                  typeName: "Yellow Card",
                  result: null,
                  playerName: null,
                  relatedPlayerName: null,
                },
              ],
            }}
          />
        ),
      });
      expect(
        screen.getByText(en ? "Normal Goal · United · 1-0" : "ทำประตู · United · 1-0"),
      ).toBeTruthy();
      expect(screen.getAllByText(en ? /Yellow Card/ : /ใบเหลือง/)).toHaveLength(1);
    },
  );
  it("hides unavailable shootout rows, preserving a recorded zero and the quota warning", async () => {
    const screen = await renderRouter({
      index: () => (
        <MatchData
          en
          fixture={{
            ...fixture,
            detailIssue: "quota",
            scores: [
              { description: "PENALTY", goals: null, teamId: null, location: "home" },
              { description: "FULLTIME", goals: 0, teamId: null, location: "away" },
            ],
          }}
        />
      ),
    });
    expect(screen.queryByText(/PENALTY/)).toBeNull();
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText(/FULLTIME/)).toBeTruthy();
    expect(screen.getByText(/quota/)).toBeTruthy();
    expect(screen.getByText("Key events")).toBeTruthy();
    expect(screen.getByText(/Match statistics are temporarily unavailable/)).toBeTruthy();
  });
  it("tells a limited detail check apart from empty provider sections", async () => {
    const screen = await renderRouter({
      ...routes,
      index: () => (
        <MatchData fixture={{ ...fixture, events: [], detailIssue: "quota", dataStatus: {} }} />
      ),
    });
    expect(screen.getByText(/โควตา/)).toBeTruthy();
    expect(screen.getByText(/ยังไม่ได้ตรวจข้อมูลสถิติการแข่งขัน/)).toBeTruthy();
    expect(screen.queryByText("ยังไม่มีเหตุการณ์ในเกม")).toBeNull();
  });
  it.each([
    ["A. Smith", 65],
    ["J. Doe", 78],
  ])("opens %s from the match event using its GOAL ID", async (name, id) => {
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText(String(name)));
    expect(await screen.findByText("Player " + id)).toBeTruthy();
  });
  it("shows provider and section failures instead of announcing empty match information", async () => {
    const screen = await renderRouter(routes);
    expect(screen.getByText(/โหลดสถิติการแข่งขันไม่ได้/)).toBeTruthy();
    expect(screen.getByText(/ผู้ให้บริการไม่มีข้อมูลรายชื่อผู้เล่น/)).toBeTruthy();
    expect(screen.queryByText("ยังไม่มีการประกาศรายชื่อ")).toBeNull();
  });
});

it.each([false, true])(
  "shows confirmed provider numbers, including players outside the lineup, and opens profiles (en=%s)",
  async (en) => {
    const team = { id: 12, name: "United", imageUrl: null, shortCode: null, founded: null };
    const stats = {
      teamId: 12,
      playerId: 301,
      playerName: "S. Green",
      jerseyNumber: 14,
      minutes: 77,
      rating: 7.42,
      goals: 0,
      assists: 1,
      shotsOnTarget: 2,
      saves: null,
    };
    const detail: FootballFixtureDetail = {
      ...fixture,
      participants: [{ team, location: "home", winner: true }],
      state: { code: "FT", name: "Finished", id: 5 },
      lineups: [
        {
          id: 1,
          typeId: 11,
          playerId: 301,
          teamId: 12,
          playerName: "S. Green",
          jerseyNumber: 14,
          formationField: "2:1",
          formationPosition: 2,
          positionId: null,
        },
      ],
      playerStatistics: [
        stats,
        {
          ...stats,
          playerId: 302,
          playerName: "F. Lake",
          rating: null,
          saves: 4,
          jerseyNumber: 33,
        },
      ],
      dataStatus: { players: { state: "available" } },
    };
    const screen = await renderRouter({
      ...routes,
      index: () => <MatchData fixture={detail} first="lineups" en={en} />,
    });
    expect(
      screen.getByText(en ? "Player stats · API-Football" : "สถิตินักเตะ · API-Football"),
    ).toBeTruthy();
    expect(screen.getByText("7.42")).toBeTruthy();
    expect(
      screen.getByText(
        en ? "77 min · 1 assist · 2 shots on target" : "77 นาที · 1 แอสซิสต์ · ยิงตรงกรอบ 2 ครั้ง",
      ),
    ).toBeTruthy();
    expect(screen.getByText(en ? /4 saves/ : /เซฟ 4 ครั้ง/)).toBeTruthy();
    await fireEvent.press(screen.getByText(/F. Lake/));
    expect(screen.getByText("Player 302")).toBeTruthy();
  },
);
