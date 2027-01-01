// @vitest-environment jsdom
import { ApiRequestError } from "@goal-app/api-client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import TeamPage from "@/app/team/[teamId]/page";
import PlayerPage from "@/app/player/[playerId]/page";
import LeaguePage from "@/app/league/[leagueId]/page";
import TeamError from "@/app/team/[teamId]/error";
import PlayerError from "@/app/player/[playerId]/error";
import TeamNotFound from "@/app/team/[teamId]/not-found";
import PlayerNotFound from "@/app/player/[playerId]/not-found";
import LeagueError from "@/app/league/[leagueId]/error";
import LeagueNotFound from "@/app/league/[leagueId]/not-found";

const api = vi.hoisted(() => ({
  getFootballTeam: vi.fn(),
  getFootballPlayer: vi.fn(),
  getFootballLeague: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ refresh: api.refresh }),
}));
vi.mock("@/lib/api", () => ({ goalApi: () => api }));
vi.mock("@/components/community/favorite-button", () => ({ FavoriteButton: () => null }));

const team = { id: 12, name: "River FC", founded: 1900, shortCode: "RFC", imageUrl: null };
const fixture = {
  id: 81,
  name: "River FC - City",
  league: { id: 7, name: "Cup" },
  seasonId: 44,
  startsAt: "2026-10-01T17:00:00Z",
  state: { code: "FT" },
  isLive: false,
  homeScore: 0,
  awayScore: 1,
  participants: [
    { location: "home", team, winner: false },
    { location: "away", team: { ...team, id: 14, name: "City" }, winner: true },
  ],
};
const player = { id: 24, displayName: "River Junior", imageUrl: null, dateOfBirth: null };
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/team/12?q=River&types=team");
  api.getFootballTeam.mockReset().mockResolvedValue({ team, fixtures: [] });
  api.getFootballPlayer.mockReset().mockResolvedValue({ player, recentFixtures: [] });
  api.getFootballLeague.mockReset().mockResolvedValue({
    league: fixture.league,
    standings: [],
    season: null,
    fixtures: [],
    fixturesIncomplete: true,
  });
  api.refresh.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const showTeam = (teamId = "12") => TeamPage({ params: Promise.resolve({ teamId }) });
const showPlayer = (playerId = "24") => PlayerPage({ params: Promise.resolve({ playerId }) });
const href = (url: string) => document.querySelector(`a[href="${url}"]`);

it.each(["01", "0x12", "1e2", "2.0", "9007199254740993"])(
  "rejects non-canonical profile IDs %s before lookup",
  async (id) => {
    await expect(showTeam(id)).rejects.toThrow("NOT_FOUND");
    await expect(showPlayer(id)).rejects.toThrow("NOT_FOUND");
    expect(api.getFootballTeam).not.toHaveBeenCalled();
    expect(api.getFootballPlayer).not.toHaveBeenCalled();
  },
);
it("routes deleted records to not found and transient failures to retry", async () => {
  api.getFootballTeam.mockRejectedValueOnce(new ApiRequestError("gone", 404));
  api.getFootballPlayer.mockRejectedValueOnce(new ApiRequestError("offline", 503));
  await expect(showTeam()).rejects.toThrow("NOT_FOUND");
  await expect(showPlayer()).rejects.toThrow("offline");
});
it.each([TeamError, PlayerError, LeagueError])(
  "re-fetches failed profile data on retry",
  async (ProfileError) => {
    const retry = vi.fn();
    await act(async () => root.render(<ProfileError error={new Error("offline")} retry={retry} />));
    await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
    expect(retry).toHaveBeenCalledOnce();
    expect(href("/explore?q=River&types=team")).toBeTruthy();
  },
);
it.each([TeamNotFound, PlayerNotFound, LeagueNotFound])(
  "allows a return to Explore for deleted content",
  async (Missing) => {
    await act(async () => root.render(<Missing />));
    expect(href("/explore?q=River&types=team")).toBeTruthy();
    expect(document.body.textContent).toContain("ไม่พบ");
  },
);
it("links real team form, opponent and exact league season, restoring Explore filters", async () => {
  api.getFootballTeam.mockResolvedValue({
    team,
    fixtures: [
      fixture,
      { ...fixture, id: 82, state: { code: "NS" }, startsAt: "2027-10-01T17:00:00Z" },
    ],
  });
  await act(async () => root.render(await showTeam()));
  expect(href("/explore?q=River&types=team")).toBeTruthy();
  expect(href("/compare?entityType=team&leftId=12")).toBeTruthy();
  expect(href("/league/7?seasonId=44")).toBeTruthy();
  expect(href("/team/14")).toBeTruthy();
  expect(href("/match/82")).toBeTruthy();
  expect(document.querySelector('nav[aria-label="ฟอร์มล่าสุด"]')?.textContent).toBe("L");
  expect(document.querySelector('nav[aria-label="ฟอร์มล่าสุด"] a')?.getAttribute("href")).toBe(
    "/match/81",
  );
});
it("keeps saved standings visible during an English retry", async () => {
  api.getFootballLeague.mockResolvedValue({
    league: fixture.league,
    fixtures: [fixture],
    season: { id: 44, name: "2026" },
    standings: [{ position: 1, team, details: { PLAYED: 2 }, points: 6 }],
    standingsStatus: { state: "error", checkedAt: null },
  });
  await act(async () =>
    root.render(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "7" }),
        searchParams: Promise.resolve({ language: "en", seasonId: "44" }),
      }),
    ),
  );
  expect(document.body.textContent).toContain("Showing saved standings");
  expect(document.querySelector("table a")?.getAttribute("href")).toBe("/team/12?language=en");
  const retry = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "Retry standings",
  );
  await act(async () => retry!.click());
  expect(api.refresh).toHaveBeenCalledOnce();
  expect(document.querySelector("table")?.textContent).toContain(team.name);
});

it("keeps English through the club, a season, the form guide and player history", async () => {
  const searchParams = Promise.resolve({ language: "en" });
  api.getFootballTeam.mockResolvedValue({
    team,
    fixtures: [fixture, { ...fixture, id: 82, state: { code: "PST" } }],
  });
  await act(async () =>
    root.render(await TeamPage({ params: Promise.resolve({ teamId: "12" }), searchParams })),
  );
  expect(href("/team/14?language=en")).toBeTruthy();
  expect(href("/league/7?seasonId=44&language=en")).toBeTruthy();
  expect(href("/compare?entityType=team&leftId=12&language=en")).toBeTruthy();
  expect(document.querySelector('nav[aria-label="Recent form"] a')?.getAttribute("href")).toBe(
    "/match/81?language=en",
  );
  const postponed = href("/match/82?language=en");
  expect(postponed?.textContent).toContain("Postponed");
  expect(postponed?.textContent).not.toMatch(/2026|2569/);
  api.getFootballLeague.mockResolvedValue({
    league: fixture.league,
    fixtures: [fixture],
    standings: [],
    season: { id: 44, name: "2026" },
    seasons: [
      { id: 44, name: "2026" },
      { id: 43, name: "2025" },
    ],
  });
  await act(async () =>
    root.render(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "7" }),
        searchParams: Promise.resolve({ language: "en", seasonId: "44" }),
      }),
    ),
  );
  expect(api.getFootballLeague).toHaveBeenCalledWith(7, { seasonId: 44 });
  expect(href("/league/7?seasonId=43&language=en")).toBeTruthy();
  expect(href("/team/12?language=en")).toBeTruthy();
  expect(href("/match/81?language=en")).toBeTruthy();
  expect(document.body.textContent).toContain("Standings");
  expect(document.body.textContent).not.toContain("ยังไม่มีตารางคะแนน");
  api.getFootballPlayer.mockResolvedValue({
    player,
    recentFixtures: [
      {
        fixtureId: 81,
        fixtureName: fixture.name,
        teamId: 12,
        teamName: team.name,
        startsAt: fixture.startsAt,
        goals: 0,
        assists: 1,
        participation: "starter",
        minutes: 90,
      },
    ],
  });
  await act(async () =>
    root.render(await PlayerPage({ params: Promise.resolve({ playerId: "24" }), searchParams })),
  );
  expect(href("/match/81?language=en")).toBeTruthy();
  expect(href("/team/12?language=en")).toBeTruthy();
  expect(href("/compare?entityType=player&leftId=24&language=en")).toBeTruthy();
  expect(document.body.textContent).toContain("Starter · 90 min · 0 goals · 1 assist");
});

it("renders per-match player data, retaining zero and distinguishing unknown values from unused substitutes", async () => {
  const appearance = {
    fixtureId: 81,
    fixtureName: fixture.name,
    teamId: 12,
    teamName: team.name,
    startsAt: fixture.startsAt,
    jerseyNumber: 0,
  };
  api.getFootballPlayer.mockResolvedValue({
    player,
    recentFixtures: [
      { ...appearance, goals: 0, assists: 1, rating: 7.5, minutes: 0, participation: "substitute" },
      {
        ...appearance,
        fixtureId: 82,
        teamName: null,
        jerseyNumber: null,
        participation: "unused",
        goals: 0,
        assists: 0,
        rating: 0,
        minutes: null,
      },
    ],
  });
  await act(async () => root.render(await showPlayer()));
  expect(href("/compare?entityType=player&leftId=24")).toBeTruthy();
  expect(href("/match/81")).toBeTruthy();
  expect(href("/team/12")?.textContent).toContain(team.name);
  const rows = document.querySelectorAll("article");
  for (const text of ["0 ประตู", "1 แอสซิสต์", "0 นาที", "เรตติ้ง 7.5", "หมายเลข 0", "ลงสำรอง"])
    expect(rows[0]?.textContent).toContain(text);
  expect(rows[1]?.textContent).toContain("สำรองไม่ได้ลงสนาม");
  expect(rows[1]?.textContent).not.toMatch(/0 ประตู|0 แอสซิสต์|เรตติ้ง 0/);
  expect(rows[1]?.textContent).not.toContain("0 นาที");
});
it.each(["team", "league", "player"])(
  "retries an incomplete %s without presenting a false empty state",
  async (type) => {
    api.getFootballPlayer.mockResolvedValue({
      player,
      recentFixtures: [],
      fixturesIncomplete: true,
    });
    api.getFootballTeam.mockResolvedValue({ team, fixtures: [fixture], fixturesIncomplete: true });
    const page =
      type === "player"
        ? showPlayer()
        : type === "team"
          ? showTeam()
          : LeaguePage({ params: Promise.resolve({ leagueId: "7" }) });
    await act(async () => root.render(await page));
    expect(document.body.textContent).toContain("โหลดข้อมูลการแข่งขันได้ไม่ครบ");
    expect(document.body.textContent).not.toContain("ยังไม่มีโปรแกรมการแข่งขัน");
    expect(document.body.textContent).not.toContain("ยังไม่มีข้อมูลการแข่งขันล่าสุด");
    if (type === "team") expect(href("/match/81")).toBeTruthy();
    await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
    expect(api.refresh).toHaveBeenCalledOnce();
  },
);

it("returns to the original English search without carrying over the league season", async () => {
  window.history.replaceState(null, "", "/league/7?language=en&q=League+Cup&types=league");
  await act(async () =>
    root.render(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "7" }),
        searchParams: Promise.resolve({ language: "en", q: "League Cup", types: "league" }),
      }),
    ),
  );
  expect(href("/explore?language=en&q=League+Cup&types=league")).toBeTruthy();
});
