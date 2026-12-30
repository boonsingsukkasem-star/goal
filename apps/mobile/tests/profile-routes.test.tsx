import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { useLocalSearchParams } from "expo-router";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Text } from "react-native";

import { goalApi } from "@/lib/api";
import LeagueScreen from "../app/league/[leagueId]";
import TeamScreen from "../app/team/[teamId]";
import PlayerScreen from "../app/player/[playerId]";

jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: null, loading: false }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    getFootballLeague: jest.fn(async () => ({
      league: { id: 39, name: "Premier League" },
      standings: [{ team: { id: 19, name: "United" }, points: 47, position: 1 }],
      fixtures: [],
    })),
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

describe("profile navigation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
