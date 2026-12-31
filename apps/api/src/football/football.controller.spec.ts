import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { FootballComparisonCatalogService } from "./football-comparison-catalog.service";
import type { FootballCronService } from "./football-cron.service";
import type { FootballExploreService } from "./football-explore.service";
import type { FootballReadService } from "./football-read.service";
import type { FootballSyncService } from "./football-sync.service";
import { FootballController } from "./football.controller";

function setup() {
  const refreshStandingsIfDue = vi.fn().mockResolvedValue(undefined);
  const getStandings = vi.fn().mockResolvedValue({ leagueId: 39, seasonId: 2026, data: [] });
  const getLeague = vi.fn().mockResolvedValue({ season: { id: 75 }, standings: [] });
  const controller = new FootballController(
    { getStandings, getLeague } as unknown as FootballReadService,
    {} as FootballCronService,
    { refreshStandingsIfDue } as unknown as FootballSyncService,
    {} as FootballExploreService,
    {} as FootballComparisonCatalogService,
  );
  return { controller, getStandings, getLeague, refreshStandingsIfDue };
}

describe("FootballController standings", () => {
  it("opens the unique current fixture for an outdated archived link", async () => {
    const getFixture = vi
      .fn()
      .mockResolvedValueOnce({ id: 7, source: "archived", state: { code: null } })
      .mockResolvedValueOnce({ id: 23, source: "api-football", homeScore: 7, awayScore: 0 });
    const refreshFixtureIfDue = vi.fn();
    const controller = new FootballController(
      {
        getFixture,
        findCurrentFixtureId: vi.fn().mockResolvedValue(23),
      } as unknown as FootballReadService,
      {} as FootballCronService,
      { refreshFixtureIfDue } as unknown as FootballSyncService,
      {} as FootballExploreService,
      {} as FootballComparisonCatalogService,
    );
    expect(await controller.getFixture(7)).toMatchObject({ id: 23, homeScore: 7, awayScore: 0 });
    expect(refreshFixtureIfDue).toHaveBeenLastCalledWith(23);
  });
  it("returns a cached score with the separate detail status when the request budget is reserved", async () => {
    const fixture = { id: 77, homeScore: 3, awayScore: 2 };
    const controller = new FootballController(
      { getFixture: vi.fn().mockResolvedValue(fixture) } as unknown as FootballReadService,
      {} as FootballCronService,
      { refreshFixtureIfDue: vi.fn().mockResolvedValue("quota") } as unknown as FootballSyncService,
      {} as FootballExploreService,
      {} as FootballComparisonCatalogService,
    );
    expect(await controller.getFixture(77)).toEqual({ ...fixture, detailIssue: "quota" });
    expect(fixture).not.toHaveProperty("detailIssue");
  });
  it("refreshes and reads only the season a visitor chose", async () => {
    const { controller, getLeague, refreshStandingsIfDue } = setup();
    await expect(controller.getLeague(39, 75)).resolves.toMatchObject({ season: { id: 75 } });
    expect(refreshStandingsIfDue).toHaveBeenCalledWith(39, 75);
    expect(getLeague).toHaveBeenCalledWith(39, 75);
  });

  it("does not fall back to the current table for an invalid season", async () => {
    const { controller, getLeague, refreshStandingsIfDue } = setup();
    await expect(controller.getLeague(39, 0)).rejects.toThrow(BadRequestException);
    expect(refreshStandingsIfDue).not.toHaveBeenCalled();
    expect(getLeague).not.toHaveBeenCalled();
  });

  it.each(["getLeague", "getTeam", "getPlayer", "getFixture"] as const)(
    "validates IDs on %s before reading or refreshing data",
    async (method) => {
      const { controller } = setup();
      await expect(async () => controller[method](Number.MAX_SAFE_INTEGER + 1)).rejects.toThrow(
        BadRequestException,
      );
      await expect(async () => controller[method](0)).rejects.toThrow(BadRequestException);
    },
  );

  it.each([
    [0, 2026],
    [-1, 2026],
    [39, 0],
    [39, -1],
    [39, Number.MAX_SAFE_INTEGER + 1],
  ])("rejects league %s and season %s before refresh or read", async (league, season) => {
    const { controller, getStandings, refreshStandingsIfDue } = setup();
    await expect(controller.getStandings(league, season)).rejects.toThrow(BadRequestException);
    expect(refreshStandingsIfDue).not.toHaveBeenCalled();
    expect(getStandings).not.toHaveBeenCalled();
  });

  it("reports a temporary quota issue separately from the saved season status on both routes", async () => {
    const { controller, getStandings, getLeague, refreshStandingsIfDue } = setup();
    const status = { state: "available", checkedAt: "2026-12-31T12:00:00Z" };
    refreshStandingsIfDue.mockResolvedValue("quota");
    getStandings.mockResolvedValue({
      leagueId: 39,
      seasonId: 75,
      data: [{ points: 0 }],
      availability: status,
    });
    getLeague.mockResolvedValue({
      season: { id: 75 },
      standings: [{ points: 0 }],
      standingsStatus: status,
    });
    const expected = { ...status, refreshIssue: "quota" };
    await expect(controller.getLeague(39, 75)).resolves.toMatchObject({
      standingsStatus: expected,
      standings: [{ points: 0 }],
    });
    await expect(controller.getStandings(39, 75)).resolves.toMatchObject({
      availability: expected,
      data: [{ points: 0 }],
    });
  });

  it("reports an access denial with cached standings instead of implying a fresh table", async () => {
    const { controller, getStandings, refreshStandingsIfDue } = setup();
    refreshStandingsIfDue.mockResolvedValue("plan_limited");
    getStandings.mockResolvedValue({
      leagueId: 39,
      seasonId: 2026,
      data: [{ points: 99 }],
      availability: { state: "available", checkedAt: "2026-09-18T12:00:00Z" },
    });
    await expect(controller.getStandings(39, 2026)).resolves.toMatchObject({
      data: [{ points: 99 }],
      availability: { state: "plan_limited", checkedAt: "2026-09-18T12:00:00Z" },
    });
  });

  it("refreshes and reads a valid league and season", async () => {
    const { controller, getStandings, refreshStandingsIfDue } = setup();
    await expect(controller.getStandings(39, 2026)).resolves.toMatchObject({ data: [] });
    expect(refreshStandingsIfDue).toHaveBeenCalledWith(39, 2026);
    expect(getStandings).toHaveBeenCalledWith(39, 2026);
  });
});
