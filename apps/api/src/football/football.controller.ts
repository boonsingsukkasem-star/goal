import { Controller, Get, Inject, Param, ParseIntPipe, Query } from "@nestjs/common";
import type {
  FootballFixtureDetail,
  FootballFixturePage,
  FootballCatalogResponse,
  FootballComparisonOptionsResponse,
  FootballLeagueProfile,
  FootballPlayerProfile,
  FootballStandings,
  FootballTeamProfile,
} from "@goal-app/contracts";
import { ApiExtraModels, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";

import { assertPositiveId } from "../common/http/assert-positive-id";
import { ApiPublicReadErrors } from "../common/openapi/api-error-responses";
import { openApiSchemaNames, openApiSchemaRef } from "../common/openapi/contract-schemas";
import {
  FootballComparisonOptionsQueryDto,
  FootballExploreQueryDto,
  FixtureListQueryDto,
} from "./football.dto";
import { FootballComparisonCatalogService } from "./football-comparison-catalog.service";
import { FootballExploreService } from "./football-explore.service";
import { FootballCronService } from "./football-cron.service";
import { FootballSyncService } from "./football-sync.service";
import { FootballReadService } from "./football-read.service";

function standingsStatus(
  saved: FootballStandings["availability"],
  issue: "quota" | "plan_limited" | "error",
): NonNullable<FootballStandings["availability"]> {
  return issue === "quota"
    ? { state: saved?.state ?? "pending", checkedAt: saved?.checkedAt ?? null, refreshIssue: issue }
    : { state: issue, checkedAt: saved?.checkedAt ?? null };
}

@ApiTags("football")
@ApiExtraModels(FixtureListQueryDto, FootballExploreQueryDto, FootballComparisonOptionsQueryDto)
@Controller({ path: "football", version: "1" })
export class FootballController {
  constructor(
    @Inject(FootballReadService) private readonly football: FootballReadService,
    @Inject(FootballCronService) private readonly cron: FootballCronService,
    @Inject(FootballSyncService) private readonly sync: FootballSyncService,
    @Inject(FootballExploreService) private readonly exploreService: FootballExploreService,
    @Inject(FootballComparisonCatalogService)
    private readonly comparisonCatalog: FootballComparisonCatalogService,
  ) {}

  @Get("comparison-options")
  @ApiOperation({
    operationId: "listFootballComparisonOptions",
    summary: "Browse football team or player options for AI comparison",
  })
  @ApiOkResponse({
    schema: openApiSchemaRef(openApiSchemaNames.footballComparisonOptionsResponse),
  })
  @ApiPublicReadErrors()
  comparisonOptions(
    @Query() query: FootballComparisonOptionsQueryDto,
  ): Promise<FootballComparisonOptionsResponse> {
    return this.comparisonCatalog.list(query);
  }

  @Get("explore")
  @ApiOperation({
    operationId: "exploreFootballCatalog",
    summary: "Browse or search football entities",
  })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballCatalogResponse) })
  @ApiPublicReadErrors()
  explore(@Query() query: FootballExploreQueryDto): Promise<FootballCatalogResponse> {
    return this.exploreService.explore(query);
  }

  @Get("fixtures")
  @ApiOperation({ operationId: "listFootballFixtures", summary: "List fixtures and results" })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballFixturePage) })
  @ApiPublicReadErrors()
  async listFixtures(@Query() query: FixtureListQueryDto): Promise<FootballFixturePage> {
    const page = await this.football.listFixtures(query);
    const scheduled = await this.cron.refreshFeedIfDue(query, page.feed);
    if (!scheduled && page.feed) page.feed.issueCode ??= "sync";
    return page;
  }

  @Get("fixtures/:fixtureId")
  @ApiOperation({
    operationId: "getFootballFixture",
    summary: "Get match details, events, scores, lineups, and formations",
  })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballFixtureDetail) })
  @ApiPublicReadErrors({ notFound: true })
  async getFixture(
    @Param("fixtureId", ParseIntPipe) fixtureId: number,
  ): Promise<FootballFixtureDetail> {
    assertPositiveId(fixtureId, "fixtureId");
    let detailIssue = await this.sync.refreshFixtureIfDue(fixtureId);
    let fixture = await this.football.getFixture(fixtureId);
    if (fixture.source === "archived" && fixture.state.code === null) {
      const current = await this.football.findCurrentFixtureId(fixture);
      if (current) {
        detailIssue = await this.sync.refreshFixtureIfDue(current);
        fixture = await this.football.getFixture(current);
      }
    }
    return detailIssue ? { ...fixture, detailIssue } : fixture;
  }

  @Get("leagues/:leagueId/standings")
  @ApiOperation({
    operationId: "getFootballStandings",
    summary: "Get a league table for a season",
  })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballStandings) })
  @ApiPublicReadErrors({ notFound: true })
  async getStandings(
    @Param("leagueId", ParseIntPipe) leagueId: number,
    @Query("seasonId", ParseIntPipe) seasonId: number,
  ): Promise<FootballStandings> {
    assertPositiveId(leagueId, "leagueId");
    assertPositiveId(seasonId, "seasonId");
    const issue = await this.sync.refreshStandingsIfDue(leagueId, seasonId);
    const table = await this.football.getStandings(leagueId, seasonId);
    if (issue) table.availability = standingsStatus(table.availability, issue);
    return table;
  }

  @Get("leagues/:leagueId")
  @ApiOperation({
    operationId: "getFootballLeague",
    summary: "Get a league profile, table, and fixtures",
  })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballLeagueProfile) })
  @ApiQuery({
    name: "seasonId",
    required: false,
    description: "GOAL season ID from this league. Defaults to the current or latest season.",
    schema: { type: "integer", minimum: 1 },
  })
  @ApiPublicReadErrors({ notFound: true })
  async getLeague(
    @Param("leagueId", ParseIntPipe) leagueId: number,
    @Query("seasonId", new ParseIntPipe({ optional: true })) seasonId?: number,
  ): Promise<FootballLeagueProfile> {
    assertPositiveId(leagueId, "leagueId");
    if (seasonId !== undefined) assertPositiveId(seasonId, "seasonId");
    const issue = await this.sync.refreshStandingsIfDue(leagueId, seasonId);
    const profile = await this.football.getLeague(leagueId, seasonId);
    if (issue && profile.season)
      profile.standingsStatus = standingsStatus(profile.standingsStatus, issue);
    return profile;
  }

  @Get("teams/:teamId")
  @ApiOperation({ operationId: "getFootballTeam", summary: "Get a team profile and fixtures" })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballTeamProfile) })
  @ApiPublicReadErrors({ notFound: true })
  getTeam(@Param("teamId", ParseIntPipe) teamId: number): Promise<FootballTeamProfile> {
    assertPositiveId(teamId, "teamId");
    return this.football.getTeam(teamId);
  }

  @Get("players/:playerId")
  @ApiOperation({
    operationId: "getFootballPlayer",
    summary: "Get a player profile and recent fixtures",
  })
  @ApiOkResponse({ schema: openApiSchemaRef(openApiSchemaNames.footballPlayerProfile) })
  @ApiPublicReadErrors({ notFound: true })
  getPlayer(@Param("playerId", ParseIntPipe) playerId: number): Promise<FootballPlayerProfile> {
    assertPositiveId(playerId, "playerId");
    return this.football.getPlayer(playerId);
  }
}
