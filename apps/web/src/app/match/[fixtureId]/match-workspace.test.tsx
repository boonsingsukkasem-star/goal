import type { FootballFixtureDetail } from "@goal-app/api-client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { formatKickoff, matchRefreshInterval } from "./match-presentation";
import { freshestAnalysis, MatchHero, MatchWorkspace } from "./match-workspace";

const fixture: FootballFixtureDetail = {
  id: 42,
  name: "Home vs Away",
  startsAt: "2026-09-18T18:30:00.000Z",
  state: { id: 1, code: "NS", name: "Not Started" },
  isLive: false,
  homeScore: null,
  awayScore: null,
  league: { id: 82, name: "Bundesliga", imageUrl: null },
  seasonId: 1,
  stage: null,
  round: { id: 4, name: "4" },
  participants: [],
  events: [],
  formations: [],
  lineups: [],
  momentum: [],
  resultInfo: null,
  scores: [],
  statistics: [],
  lengthMinutes: 90,
};

function renderMatch(value: FootballFixtureDetail) {
  return renderToStaticMarkup(
    createElement(MatchWorkspace, {
      fixture: value,
      initialAi: { analysis: null, fixtureId: value.id, status: null, updatedAt: null },
    }),
  );
}

describe("match presentation", () => {
  it("honors a lineup alert on the first render", () => {
    const html = renderToStaticMarkup(
      createElement(MatchWorkspace, {
        fixture,
        initialAi: null,
        initialTab: "lineups",
      }),
    );
    expect(html).toMatch(/data-state="active"[^>]*id="[^"]*-trigger-lineups"/);
  });
  it("distinguishes a deferred detail check from missing provider xG", () => {
    const limited = {
      ...fixture,
      source: "api-football" as const,
      state: { id: 5, code: "FT", name: "Finished" },
      detailIssue: "quota" as const,
    };
    const html = renderToStaticMarkup(createElement(MatchHero, { fixture: limited }));
    expect(html).toContain("โควตา");
    expect(html).not.toContain("ผู้ให้บริการยังไม่มีค่า xG");
    expect(renderMatch(limited)).toContain("ยังไม่ได้ตรวจเหตุการณ์");
    const checked = {
      ...limited,
      detailIssue: undefined,
      dataStatus: { statistics: { state: "available" as const } },
    };
    expect(renderToStaticMarkup(createElement(MatchHero, { fixture: checked }))).toContain(
      "ผู้ให้บริการยังไม่มีค่า xG",
    );
  });
  it("opens the league in the season of the selected match", () => {
    expect(renderToStaticMarkup(createElement(MatchHero, { fixture }))).toContain(
      'href="/league/82?seasonId=1"',
    );
  });

  it("uses the provider clock even when no goal has been scored and respects half time", () => {
    const live = {
      ...fixture,
      isLive: true,
      elapsed: 72,
      state: { id: 22, code: "2H", name: "Second half" },
    };
    expect(renderToStaticMarkup(createElement(MatchHero, { fixture: live }))).toContain(
      "72&#x27; LIVE",
    );
    expect(
      renderToStaticMarkup(
        createElement(MatchHero, {
          fixture: { ...live, state: { id: 3, code: "HT", name: "Half time" } },
        }),
      ),
    ).toContain("HT");
  });

  it("opens a pre-match overview rather than empty AI or live-data panels", () => {
    const html = renderMatch(fixture);
    expect(html).toContain("ก่อนการแข่งขัน");
    expect(html).toContain("รอประกาศรายชื่อก่อนเริ่มเกม");
    expect(html).toContain("Bundesliga");
    expect(html).not.toContain("ยังไม่มีเหตุการณ์");
    expect(html).not.toContain("Live GOAL momentum");
    expect(formatKickoff(fixture.startsAt)).toContain("19 ก.ย.");
    expect(formatKickoff(fixture.startsAt)).toContain("01:30");
  });

  it("does not describe a completed match as waiting to kick off", () => {
    const html = renderMatch({
      ...fixture,
      state: { id: 5, code: "FT", name: "Full Time" },
      homeScore: 2,
      awayScore: 1,
      resultInfo: "Home won",
    });
    expect(html).toContain("Match Timeline");
    expect(html).toContain("Home won");
    expect(html).not.toContain("ก่อนการแข่งขัน");
  });

  it("continues refreshing from pre-match into live and stops for terminal states", () => {
    expect(matchRefreshInterval(fixture)).toBe(60_000);
    expect(matchRefreshInterval({ ...fixture, isLive: true })).toBe(10_000);
    for (const id of [5, 7, 8, 12, 14]) {
      expect(
        matchRefreshInterval({ ...fixture, state: { id, code: null, name: null } }),
      ).toBeNull();
    }
  });
});

describe("match analysis updates", () => {
  it("accepts a newer automatic analysis while retaining newer local poll results", () => {
    const server = {
      fixtureId: 42,
      status: "completed" as const,
      analysis: null,
      updatedAt: "2026-12-30T13:01:00Z",
    };
    const local = { ...server, status: "queued" as const, updatedAt: "2026-12-30T13:00:00Z" };
    expect(freshestAnalysis(server, local)).toBe(server);
    expect(freshestAnalysis(local, server)).toBe(server);
    expect(freshestAnalysis(local, { ...server, fixtureId: 43 })).toBe(local);
    expect(freshestAnalysis({ ...local, updatedAt: null }, server)).toBe(server);
  });
});
