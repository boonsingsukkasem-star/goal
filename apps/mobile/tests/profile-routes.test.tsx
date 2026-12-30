import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { Stack, useLocalSearchParams } from "expo-router";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Text } from "react-native";

import { ApiRequestError, type FootballLeagueProfile } from "@goal-app/api-client";
import { goalApi } from "@/lib/api";
import LeagueScreen from "../app/league/[leagueId]";
import TeamScreen from "../app/team/[teamId]";
import PlayerScreen from "../app/player/[playerId]";

jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: null, loading: false }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    getFootballLeague: jest.fn(),
    getFootballTeam: jest.fn(async () => ({
      team: { id: 19, name: "United" },
      fixtures: [
        {
          id: 78,
          league: { id: 39, name: "Premier League" },
          startsAt: "2026-12-18T19:15:00Z",
          state: { code: null, name: "รออัปเดตผล" },
          isLive: false,
          participants: [
            { location: "home", team: { id: 19, name: "United" } },
            { location: "away", team: { id: 22, name: "City" } },
          ],
        },
      ],
    })),
    getFootballPlayer: jest.fn(async () => ({
      player: { id: 29, displayName: "Player A" },
      recentFixtures: [
        {
          fixtureId: 78,
          fixtureName: "United vs City",
          teamId: 19,
          jerseyNumber: 6,
          startsAt: "2026-12-18T19:15:00Z",
        },
      ],
    })),
  },
}));

function Match() {
  const { fixtureId } = useLocalSearchParams();
  return <Text>Match {fixtureId}</Text>;
}
const routes = {
  "league/[leagueId]": LeagueScreen,
  "player/[playerId]": PlayerScreen,
  "team/[teamId]": TeamScreen,
  "match/[fixtureId]": Match,
};

const seasons = [
  { id: 62, name: "2026/27", isCurrent: true, startsOn: null, endsOn: null },
  { id: 54, name: "2025/26", isCurrent: false, startsOn: null, endsOn: null },
];
function seasonProfile(index: number): FootballLeagueProfile {
  const season = seasons[index]!;
  return {
    league: { id: 39, name: "Premier League", shortCode: "EPL", type: "domestic", imageUrl: null },
    seasons,
    season,
    fixtures: [
      {
        id: 100 + index,
        name: "Home vs Away",
        homeScore: null,
        awayScore: null,
        seasonId: season.id,
        participants: [],
        league: { id: 39, name: "Premier League", imageUrl: null },
        state: { code: "FT", name: "Finished", id: 1 },
        startsAt: "2026-12-18T15:00:00Z",
        isLive: false,
      },
    ],
    standings: [
      {
        team: {
          id: 19,
          name: index ? "Old United" : "United",
          founded: null,
          imageUrl: null,
          shortCode: null,
        },
        details: index
          ? { OVERALL_MATCHES_PLAYED: 38, OVERALL_GOAL_DIFFERENCE: -5 }
          : { PLAYED: 14, GOAL_DIFFERENCE: 0 },
        points: 47,
        position: 1,
        form: null,
        movement: null,
      },
    ],
    standingsStatus: { state: index ? "error" : "available", checkedAt: "2026-09-16T20:00:00Z" },
  };
}
const seasonRoutes = {
  ...routes,
  _layout: () => <Stack screenOptions={{ headerShown: false, animation: "none" }} />,
  explore: () => <Text>Explore football</Text>,
};
const league = jest.mocked(goalApi.getFootballLeague);

describe("profile navigation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    league.mockReset().mockResolvedValue(seasonProfile(0));
  });
  it("shows selected season standings, stored data and checked date, and preserves them after visiting a team", async () => {
    league.mockResolvedValueOnce(seasonProfile(0)).mockResolvedValueOnce(seasonProfile(1));
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/league/39" });
    expect(screen.getByText("แข่ง")).toBeTruthy();
    expect(screen.getByText("GD")).toBeTruthy();
    expect(screen.getByText("14")).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "ฤดูกาล 2025/26" }));
    expect(league).toHaveBeenLastCalledWith(39, { seasonId: 54 });
    expect(screen.getByText("38")).toBeTruthy();
    expect(screen.getByText("-5")).toBeTruthy();
    expect(screen.getByText(/กำลังแสดงตารางคะแนนที่บันทึกไว้/)).toBeTruthy();
    expect(screen.getByText(/ตรวจสอบล่าสุด.*17 ก.ย. 2569/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Old United"));
    await fireEvent.press(screen.getByText("← ย้อนกลับ"));
    expect(screen.getByText("Old United")).toBeTruthy();
    await fireEvent.press(screen.getByText("Home — Away"));
    expect(screen.getByText("Match 101")).toBeTruthy();
  });
  it("honors a deep-linked season with retry, then takes a direct visitor back to Explore", async () => {
    league.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(seasonProfile(1));
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/league/39?seasonId=54" });
    expect(league).toHaveBeenCalledWith(39, { seasonId: 54 });
    await fireEvent.press(screen.getByText(/โหลดข้อมูลไม่ได้/));
    expect(league).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Old United")).toBeTruthy();
    await fireEvent.press(screen.getByText("← ย้อนกลับ"));
    expect(screen.getByText("Explore football")).toBeTruthy();
  });
  it.each(["1e2", "0", "9007199254740993"])(
    "rejects invalid season %s and allows returning to the default season",
    async (seasonId) => {
      const screen = await renderRouter(seasonRoutes, {
        initialUrl: "/league/39?seasonId=" + seasonId,
      });
      expect(league).not.toHaveBeenCalled();
      expect(screen.getByText("ไม่พบฤดูกาลนี้ในลีก")).toBeTruthy();
      await fireEvent.press(screen.getByText("ดูฤดูกาลหลัก"));
      expect(league).toHaveBeenCalledWith(39);
      expect(screen.getByText("United")).toBeTruthy();
    },
  );
  it("recovers from a season that does not belong to the league without showing a stale table", async () => {
    league
      .mockResolvedValueOnce(seasonProfile(0))
      .mockRejectedValueOnce(new ApiRequestError("No season", 404))
      .mockResolvedValueOnce({
        ...seasonProfile(0),
        standings: [],
        standingsStatus: { state: "unsupported", checkedAt: null },
      });
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/league/39" });
    await fireEvent.press(screen.getByRole("tab", { name: "ฤดูกาล 2025/26" }));
    expect(screen.queryByText("United")).toBeNull();
    await fireEvent.press(screen.getByText("ดูฤดูกาลหลัก"));
    expect(screen.getByText(/ไม่รองรับตารางคะแนน/)).toBeTruthy();
    expect(screen.getByText("Home — Away")).toBeTruthy();
  });
  it("does not present the current standings as a different season if an older API ignores the query", async () => {
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/league/39?seasonId=54" });
    expect(screen.getByText("ไม่พบฤดูกาลนี้ในลีก")).toBeTruthy();
    expect(screen.queryByText("United")).toBeNull();
    await fireEvent.press(screen.getByText("ดูฤดูกาลหลัก"));
    expect(screen.getByText("United")).toBeTruthy();
  });
  it("follows league standings into a team, distinguishes stale scores and opens the right match", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/league/39" });
    await fireEvent.press(await screen.findByText("United"));
    await waitFor(() => expect(goalApi.getFootballTeam).toHaveBeenCalledWith(19));
    expect(await screen.findByText(/รออัปเดตผล/)).toBeTruthy();
    await fireEvent.press(screen.getByText("United — City"));
    expect(await screen.findByText("Match 78")).toBeTruthy();
  });
  it("links the team for a specific player appearance without guessing the current club", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/player/29" });
    await fireEvent.press(await screen.findByText("ดูทีมในนัดนี้"));
    await waitFor(() => expect(goalApi.getFootballTeam).toHaveBeenCalledWith(19));
  });
  it("opens the competition from the team calendar", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/team/19" });
    await fireEvent.press(await screen.findByText("Premier League"));
    await waitFor(() => expect(goalApi.getFootballLeague).toHaveBeenCalledWith(39));
  });
  it.each([
    ["team", "1e2", "ทีม"],
    ["league", "0x12", "ลีก"],
    ["player", "9007199254740993", "นักเตะ"],
  ])(
    "rejects malformed %s links before looking up another profile",
    async (entity, invalid, label) => {
      const screen = await renderRouter(routes, { initialUrl: "/" + entity + "/" + invalid });
      expect(await screen.findByText("ไม่พบข้อมูล" + label)).toBeTruthy();
      expect(goalApi.getFootballLeague).not.toHaveBeenCalled();
      expect(goalApi.getFootballTeam).not.toHaveBeenCalled();
      expect(goalApi.getFootballPlayer).not.toHaveBeenCalled();
    },
  );
});
