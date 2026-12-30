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
  const controller = new FootballController(
    { getStandings } as unknown as FootballReadService,
    {} as FootballCronService,
    { refreshStandingsIfDue } as unknown as FootballSyncService,
    {} as FootballExploreService,
    {} as FootballComparisonCatalogService,
  );
  return { controller, getStandings, refreshStandingsIfDue };
}

describe("FootballController standings", () => {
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
