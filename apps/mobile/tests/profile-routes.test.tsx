import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { Stack, useLocalSearchParams } from "expo-router";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Text } from "react-native";

import {
  ApiRequestError,
  type FootballLeagueProfile,
  type FootballPlayerProfile,
  type FootballTeamProfile,
} from "@goal-app/api-client";
import { FixtureList } from "@/components/fixture-list";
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
  const { fixtureId, language } = useLocalSearchParams();
  return (
    <Text>
      Match {fixtureId}
      {language === "en" ? " EN" : ""}
    </Text>
  );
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
const team = jest.mocked(goalApi.getFootballTeam);
const player = jest.mocked(goalApi.getFootballPlayer);

function teamProfile(): FootballTeamProfile {
  const united = { id: 19, name: "United", founded: null, imageUrl: null, shortCode: null };
  const city = { ...united, id: 22, name: "City" };
  const first = {
    ...seasonProfile(1).fixtures[0]!,
    id: 401,
    homeScore: 2,
    awayScore: 0,
    startsAt: "2026-01-01T10:00:00Z",
    participants: [
      { location: "home" as const, team: united, winner: null },
      { location: "away" as const, team: city, winner: null },
    ],
  };
  return {
    team: united,
    fixtures: [
      first,
      {
        ...first,
        id: 402,
        startsAt: "2026-01-02T10:00:00Z",
        participants: [
          { location: "home", team: city, winner: null },
          { location: "away", team: united, winner: null },
        ],
      },
      { ...first, id: 403, startsAt: "2026-01-03T10:00:00Z", homeScore: 0 },
      {
        ...first,
        id: 404,
        startsAt: "2026-01-04T10:00:00Z",
        state: { id: 5, name: "Live", code: "1H" },
        isLive: true,
      },
    ],
  };
}

const appearance = {
  fixtureId: 78,
  fixtureName: "United vs City",
  teamId: 19,
  jerseyNumber: 6,
  startsAt: "2026-12-18T19:15:00Z",
  teamName: "United",
};
const playerProfile: FootballPlayerProfile = {
  player: { id: 29, displayName: "Player A", imageUrl: null, dateOfBirth: null },
  recentFixtures: [appearance],
};

describe("profile navigation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    league.mockReset().mockResolvedValue(seasonProfile(0));
  });
  it.each([
    ["team", "19", "Compare team"],
    ["player", "29", "Compare player"],
  ])("preselects the current %s for comparison", async (kind, id, label) => {
    function Compare() {
      const p = useLocalSearchParams();
      return <Text>{[p.entityType, p.leftId, p.language].join("/")}</Text>;
    }
    const screen = await renderRouter(
      { ...routes, compare: Compare },
      { initialUrl: "/" + kind + "/" + id + "?language=en" },
    );
    await fireEvent.press(screen.getByText(label));
    expect(screen.getByText(kind + "/" + id + "/en")).toBeTruthy();
  });
  it("opens the correct historical league from a group header and keeps the match link separate", async () => {
    league.mockResolvedValueOnce(seasonProfile(1));
    const screen = await renderRouter(
      { ...seasonRoutes, index: () => <FixtureList en fixtures={seasonProfile(1).fixtures} /> },
      { initialUrl: "/" },
    );
    await fireEvent.press(screen.getByText("Premier League"));
    expect(league).toHaveBeenCalledWith(39, { seasonId: 54 });
    expect(screen.getByText("Standings")).toBeTruthy();
    await fireEvent.press(screen.getByText("← Back"));
    await fireEvent.press(screen.getByText("Home"));
    expect(screen.getByText("Match 101 EN")).toBeTruthy();
  });
  it.each(["team", "league"])(
    "links the saved score and its observation time on the %s screen to the right match",
    async (kind) => {
      const snapshot = {
        ...teamProfile().fixtures[0]!,
        state: { code: null, name: "รออัปเดตผล", id: 3 },
        scoreObservedAt: "2026-01-01T11:39:00Z",
        isLive: false,
      };
      if (kind === "team") team.mockResolvedValueOnce({ ...teamProfile(), fixtures: [snapshot] });
      else league.mockResolvedValueOnce({ ...seasonProfile(0), fixtures: [snapshot] });
      const screen = await renderRouter(seasonRoutes, {
        initialUrl: kind === "team" ? "/team/19?language=en" : "/league/39?language=en",
      });
      expect(screen.getByText(/Awaiting result/)).toBeTruthy();
      expect(screen.getByText(/Saved score.*18:39/)).toBeTruthy();
      expect(screen.queryByText("Recent form")).toBeNull();
      await fireEvent.press(screen.getByText(/Saved score.*18:39/));
      expect(screen.getByText("Match 401 EN")).toBeTruthy();
    },
  );
  it("omits the placeholder score and time of a cancelled league match", async () => {
    const profile = seasonProfile(0);
    league.mockResolvedValueOnce({
      ...profile,
      fixtures: [
        {
          ...profile.fixtures[0]!,
          state: { code: "CANC", id: 12, name: "Cancelled" },
          homeScore: 0,
          awayScore: 0,
        },
      ],
    });
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/league/39?language=en" });
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.queryByText(/22:00|0 : 0/)).toBeNull();
  });
  it("opens a result from saved form in the selected season without presenting a league table", async () => {
    const p = seasonProfile(1);
    league.mockResolvedValueOnce({
      ...p,
      fixtures: [],
      standings: [],
      standingsStatus: { state: "pending", checkedAt: null, refreshIssue: "quota" },
      formFixtures: teamProfile()
        .fixtures.filter((f) => !f.isLive)
        .map((f) => ({
          ...f,
          state: { code: "FT" as const },
          homeScore: f.homeScore!,
          awayScore: f.awayScore!,
        })),
    });
    const screen = await renderRouter(seasonRoutes, {
      initialUrl: "/league/39?seasonId=54&language=en",
    });
    expect(screen.getByText(/quota/)).toBeTruthy();
    expect(screen.getByText("Form from saved results")).toBeTruthy();
    expect(screen.queryByText("Pts")).toBeNull();
    await fireEvent.press(screen.getByLabelText(/United · Win · City/));
    expect(screen.getByText("Match 401 EN")).toBeTruthy();
  });
  it("preserves English through a season change, saved table, team and match", async () => {
    league
      .mockResolvedValueOnce(seasonProfile(0))
      .mockResolvedValueOnce(seasonProfile(1))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        ...seasonProfile(1),
        standingsStatus: { state: "available", checkedAt: null },
      });
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/league/39?language=en" });
    expect(screen.getByText("☆ Add to favorites")).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "Season 2025/26" }));
    expect(screen.getByText(/Showing saved standings/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Retry standings"));
    expect(screen.getByText("Old United")).toBeTruthy();
    await fireEvent.press(screen.getByText("Update failed · Retry"));
    expect(league).toHaveBeenLastCalledWith(39, { seasonId: 54 });
    expect(screen.queryByText(/Showing saved standings/)).toBeNull();
    await fireEvent.press(screen.getByText("Old United"));
    expect(screen.getByText("Fixtures and results")).toBeTruthy();
    expect(screen.getByText(/Awaiting result/)).toBeTruthy();
    await fireEvent.press(screen.getByText("United — City"));
    expect(screen.getByText("Match 78 EN")).toBeTruthy();
  });
  it("keeps English player stats and the team link when fixtures are incomplete", async () => {
    player.mockResolvedValueOnce({
      ...playerProfile,
      fixturesIncomplete: true,
      recentFixtures: [{ ...appearance, goals: 0, assists: 1, participation: "starter" }],
    });
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/player/29?language=en" });
    expect(screen.getByText("Recent matches")).toBeTruthy();
    expect(screen.getByText("0 goals · 1 assist")).toBeTruthy();
    expect(screen.getByText(/#6 · Starter/)).toBeTruthy();
    expect(screen.getByText(/Fixtures may be incomplete/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Team for this match · United"));
    expect(screen.getByText("Opponent · City")).toBeTruthy();
    await fireEvent.press(screen.getByText("← Back"));
    await fireEvent.press(screen.getByText("United vs City"));
    expect(screen.getByText("Match 78 EN")).toBeTruthy();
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
  it("opens the right league season from a historical team fixture after retrying a network error", async () => {
    team.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(teamProfile());
    league.mockResolvedValueOnce(seasonProfile(1));
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/team/19" });
    await fireEvent.press(screen.getByRole("button", { name: /โหลดข้อมูลไม่ได้.*ลองใหม่/ }));
    expect(team).toHaveBeenLastCalledWith(19);
    expect(team).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getAllByText("Premier League")[0]!);
    expect(league).toHaveBeenLastCalledWith(39, { seasonId: 54 });
    expect(screen.getByText("Old United")).toBeTruthy();
  });
  it("links recent form to completed games, newest first, and skips live scores", async () => {
    team.mockResolvedValueOnce(teamProfile());
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/team/19" });
    expect(screen.getByText("ฟอร์มล่าสุด")).toBeTruthy();
    expect(screen.getAllByText(/^(ชนะ|เสมอ|แพ้)$/).map((node) => node.props.children)).toEqual([
      "เสมอ",
      "แพ้",
      "ชนะ",
    ]);
    await fireEvent.press(screen.getByText("แพ้"));
    expect(screen.getByText("Match 402")).toBeTruthy();
  });
  it("opens the opposing team from either side of the fixture and preserves the previous profile on back", async () => {
    const profile = teamProfile();
    team.mockResolvedValueOnce(profile).mockResolvedValueOnce({
      team: { ...profile.team, name: "City", id: 22 },
      fixtures: [],
    });
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/team/19" });
    const opponents = screen.getAllByText("คู่แข่ง · City");
    expect(opponents).toHaveLength(4);
    expect(screen.queryByText("คู่แข่ง · United")).toBeNull();
    await fireEvent.press(opponents[1]!);
    expect(team).toHaveBeenLastCalledWith(22);
    expect(screen.getByText("City")).toBeTruthy();
    await fireEvent.press(screen.getByText("← ย้อนกลับ"));
    expect(screen.getByText("United")).toBeTruthy();
    expect(team).toHaveBeenCalledTimes(2);
  });
  it("shows supplied player stats including zero, distinguishes unused substitutes, and links to the actual fixture", async () => {
    player.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      ...playerProfile,
      recentFixtures: [
        {
          ...appearance,
          participation: "substitute",
          minutes: 12,
          goals: 0,
          assists: 1,
          rating: 7.2,
        },
        {
          ...appearance,
          fixtureId: 79,
          fixtureName: "City vs United",
          participation: "unused",
          minutes: 0,
          goals: null,
          assists: null,
          rating: null,
        },
        { ...appearance, fixtureId: 80, fixtureName: "United vs Albion", participation: "unknown" },
        {
          ...appearance,
          fixtureId: 81,
          fixtureName: "Albion vs United",
          participation: "starter",
          goals: 1,
        },
      ],
    });
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/player/29" });
    await fireEvent.press(screen.getByRole("button", { name: /โหลดข้อมูลไม่ได้.*ลองใหม่/ }));
    expect(player).toHaveBeenLastCalledWith(29);
    expect(screen.getByText(/ลงสำรอง/)).toBeTruthy();
    expect(screen.getByText(/ไม่ได้ลงสนาม/)).toBeTruthy();
    expect(screen.getByText(/ตัวจริง/)).toBeTruthy();
    expect(screen.getByText("12 นาที · 0 ประตู · 1 แอสซิสต์ · เรตติ้ง 7.2")).toBeTruthy();
    expect(screen.getByText("0 นาที")).toBeTruthy();
    expect(screen.getByText("1 ประตู")).toBeTruthy();
    expect(screen.queryByText(/0 แอสซิสต์|เรตติ้ง 0|null|undefined/)).toBeNull();
    await fireEvent.press(screen.getByText("City vs United"));
    expect(screen.getByText("Match 79")).toBeTruthy();
  });
  it("links to a named team for one fixture, with no fabricated stats or current-club claim", async () => {
    player.mockResolvedValueOnce(playerProfile);
    const screen = await renderRouter(seasonRoutes, { initialUrl: "/player/29" });
    expect(screen.queryByText(/นาที|ประตู|แอสซิสต์|เรตติ้ง|ตัวจริง|ลงสำรอง/)).toBeNull();
    await fireEvent.press(screen.getByText("ทีมในนัดนี้ · United"));
    expect(team).toHaveBeenCalledWith(19);
  });
  it.each(["player", "team"])(
    "takes a missing %s deep link back to Explore without retrying a 404",
    async (kind) => {
      const api = kind === "player" ? player : team;
      api.mockRejectedValueOnce(new ApiRequestError("Gone", 404));
      const screen = await renderRouter(seasonRoutes, { initialUrl: "/" + kind + "/33" });
      expect(
        screen.getByText(kind === "player" ? "ไม่พบข้อมูลนักเตะ" : "ไม่พบข้อมูลทีม"),
      ).toBeTruthy();
      expect(screen.queryByText(/ลองใหม่/)).toBeNull();
      await fireEvent.press(screen.getByText("← ย้อนกลับ"));
      expect(screen.getByText("Explore football")).toBeTruthy();
    },
  );
  it.each([
    ["/team/19", "United"],
    ["/league/39?seasonId=54", "Old United"],
    ["/player/29", "Player A"],
  ])(
    "keeps usable data on an incomplete %s profile, including a failed retry",
    async (initialUrl, label) => {
      const failure = new Error("offline");
      if (initialUrl.startsWith("/player"))
        player
          .mockResolvedValueOnce({ ...playerProfile, fixturesIncomplete: true, recentFixtures: [] })
          .mockRejectedValueOnce(failure)
          .mockResolvedValueOnce(playerProfile);
      else if (initialUrl.startsWith("/league"))
        league
          .mockResolvedValueOnce({ ...seasonProfile(1), fixturesIncomplete: true, fixtures: [] })
          .mockRejectedValueOnce(failure)
          .mockResolvedValueOnce(seasonProfile(1));
      else
        team
          .mockResolvedValueOnce({ ...teamProfile(), fixturesIncomplete: true, fixtures: [] })
          .mockRejectedValueOnce(failure)
          .mockResolvedValueOnce(teamProfile());
      const screen = await renderRouter(seasonRoutes, { initialUrl });
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.queryByText(/ยังไม่มีโปรแกรม|ยังไม่มีข้อมูลการแข่งขัน/)).toBeNull();
      await fireEvent.press(screen.getByText(/ข้อมูลการแข่งขันอาจไม่ครบ.*ลองใหม่/));
      expect(screen.getByText(label)).toBeTruthy();
      await fireEvent.press(screen.getByText(/อัปเดตไม่สำเร็จ.*ลองใหม่/));
      expect(screen.queryByText(/ข้อมูลการแข่งขันอาจไม่ครบ|อัปเดตไม่สำเร็จ/)).toBeNull();
      expect(screen.getByText(label)).toBeTruthy();
      if (initialUrl.startsWith("/league"))
        expect(league).toHaveBeenLastCalledWith(39, { seasonId: 54 });
    },
  );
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
