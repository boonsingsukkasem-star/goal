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
  it.each([
    ["th", "สกอร์ที่บันทึกไว้", "รออัปเดตผล"],
    ["en", "Saved score", "Awaiting result"],
  ])("labels the observed score separately from kickoff in %s", (language, saved, waiting) => {
    const snapshot = {
      ...fixture,
      homeScore: 0,
      awayScore: 0,
      source: "api-football" as const,
      state: { id: 3, code: null, name: "รออัปเดตผล" },
      startsAt: "2026-12-31T14:30:00Z",
      scoreObservedAt: "2026-12-31T15:56:45Z",
      sourceUpdatedAt: "2026-12-31T15:56:45Z",
    };
    const html = renderToStaticMarkup(
      createElement(MatchHero, { fixture: snapshot, en: language === "en" }),
    );
    expect(html).toMatch(/class="[^"]*font-headline[^"]*text-foreground[^"]*">0 - 0</);
    expect(html).toMatch(new RegExp('class="[^"]*text-muted-foreground[^"]*">' + waiting + "<"));
    expect(html).toContain(waiting);
    expect(html).toContain("21:30");
    expect(html).toMatch(new RegExp(saved + ".*22:56"));
    expect(html.match(/22:56/g)).toHaveLength(1);
    expect(html).not.toContain("LIVE");
  });
  it("links both teams in home/away order only when distinct and preserves language", () => {
    const team = { id: 19, name: "United", imageUrl: null, shortCode: null, founded: null };
    const home = { location: "home" as const, team, winner: null };
    const away = {
      location: "away" as const,
      team: { ...team, id: 22, name: "City" },
      winner: null,
    };
    const hero = (participants: FootballFixtureDetail["participants"]) =>
      renderToStaticMarkup(
        createElement(MatchHero, { fixture: { ...fixture, participants }, en: true }),
      );
    expect(hero([away, home])).toContain(
      'href="/compare?entityType=team&amp;leftId=19&amp;rightId=22&amp;language=en"',
    );
    expect(hero([away, home])).toContain('href="/team/19?language=en"');
    expect(hero([away, home])).toContain('href="/league/82?seasonId=1&amp;language=en"');
    expect(hero([home])).not.toContain("/compare?");
    expect(hero([home, { ...away, team }])).not.toContain("/compare?");
  });
  it.each([
    ["th", "จุดโทษ 2–3"],
    ["en", "Penalties 2–3"],
  ])("keeps shootout goals separate from the match score in %s", (language, label) => {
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
    const html = renderToStaticMarkup(
      createElement(MatchHero, { fixture: { ...fixture, ...result }, en: language === "en" }),
    );
    expect(html).toContain("1 - 1");
    expect(html).toContain(label);
  });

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
  it("separates xG against and labels measured momentum with its real participant", () => {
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
    const html = renderToStaticMarkup(createElement(MatchHero, { fixture: detail, en: true }));
    expect(html).toContain("xG · 0 - 1.80 · API-Football");
    const chart = renderToStaticMarkup(
      createElement(MatchWorkspace, {
        fixture: detail,
        language: "en",
        initialAi: null,
        initialTab: "ai",
      }),
    );
    expect(chart).toContain("45+1′ · City · 62/100");
    expect(chart.match(/<circle [^>]*vector-effect="non-scaling-stroke"/g)).toHaveLength(1);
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
    expect(renderToStaticMarkup(createElement(MatchHero, { fixture: checked }))).not.toContain(
      "ผู้ให้บริการยังไม่มีค่า xG",
    );
    const withShots = {
      ...checked,
      statistics: [
        { teamId: 1, typeId: 2, typeCode: "TOTAL_SHOTS", typeName: "Total Shots", value: 0 },
      ],
    };
    expect(renderToStaticMarkup(createElement(MatchHero, { fixture: withShots }))).toContain(
      "ผู้ให้บริการยังไม่มีค่า xG",
    );
    expect(
      renderToStaticMarkup(createElement(MatchHero, { fixture: limited, en: true })),
    ).toContain("Match detail quota");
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
    const html = renderToStaticMarkup(
      createElement(MatchHero, { fixture: { ...live, homeScore: 0, awayScore: 1 } }),
    );
    expect(html).toMatch(/class="[^"]*font-headline[^"]*text-foreground[^"]*">0 - 1</);
    expect(html).toMatch(/class="[^"]*text-primary[^"]*"><span[^>]*><\/span>72&#x27; LIVE/);
    expect(
      renderToStaticMarkup(
        createElement(MatchHero, {
          fixture: { ...live, state: { id: 3, code: "HT", name: "Half time" } },
        }),
      ),
    ).toContain("HT");
  });

  it("does not promise automatic refresh on an archived English pre-match page", () => {
    const html = renderToStaticMarkup(
      createElement(MatchWorkspace, {
        fixture: { ...fixture, source: "archived", state: { code: "TBD", id: 13, name: "TBD" } },
        language: "en",
        initialAi: null,
      }),
    );
    expect(html).toContain("Time to be confirmed");
    expect(html).not.toMatch(/ทุก 1 นาที|every minute|19 ก.ย./);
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

  it("dates older event snapshots in Bangkok and omits redundant or missing times", () => {
    const completed = {
      ...fixture,
      state: { id: 5, code: "FT", name: "Full time" },
      sourceUpdatedAt: "2026-12-31T16:56:56Z",
    };
    const html = (checkedAt?: string) =>
      renderMatch({ ...completed, dataStatus: { events: { state: "empty", checkedAt } } });
    expect(html("2026-12-31T15:56:45Z")).toMatch(/ตรวจเหตุการณ์ล่าสุด.*22:56.*เวลาไทย/);
    expect(html(completed.sourceUpdatedAt)).not.toContain("ตรวจเหตุการณ์ล่าสุด");
    expect(html()).not.toContain("ตรวจเหตุการณ์ล่าสุด");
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

  it("refreshes current provider observations awaiting confirmation but leaves archives alone", () => {
    for (const code of [null, "INT", "SUSP"]) {
      const waiting = {
        ...fixture,
        state: { id: 3, code, name: "รออัปเดตผล" },
        source: "api-football" as const,
      };
      expect(matchRefreshInterval(waiting)).toBe(60_000);
      expect(matchRefreshInterval({ ...waiting, source: "archived" })).toBeNull();
    }
  });
  it.each([
    ["PST", "เลื่อนแข่ง"],
    ["CANC", "ยกเลิก"],
  ])("hides invalid kickoff and placeholder score for %s", (code, label) => {
    const pending = { ...fixture, homeScore: 0, awayScore: 0, state: { id: 10, code, name: code } };
    const html = renderToStaticMarkup(createElement(MatchHero, { fixture: pending }));
    expect(html).toContain(label);
    expect(html).not.toContain(formatKickoff(pending.startsAt));
    expect(html).not.toContain("0 - 0");
  });
  it("never renders a placeholder kickoff for a time still to be confirmed", () => {
    const pending = { ...fixture, state: { id: 1, code: "TBD", name: "TBD" } };
    const html =
      renderMatch(pending) + renderToStaticMarkup(createElement(MatchHero, { fixture: pending }));
    expect(html).not.toContain(formatKickoff(pending.startsAt));
    expect(html).toContain("รอยืนยันเวลา");
  });
  it("links named participants only and labels the event, team and added time on the timeline", () => {
    const example = {
      id: 1,
      minute: 45,
      extraMinute: 2,
      typeCode: "GOAL",
      typeId: 1,
      typeName: "Normal Goal",
      result: "1-0",
      info: null,
      teamId: 8,
      playerId: 65,
      playerName: "A. Smith",
      relatedPlayerId: 78,
      relatedPlayerName: "J. Doe",
    };
    const finished: FootballFixtureDetail = {
      ...fixture,
      state: { id: 5, code: "FT", name: "Finished" },
      participants: [
        {
          team: { id: 8, name: "United", imageUrl: null, shortCode: null, founded: null },
          location: "home",
          winner: null,
        },
      ],
      events: [
        example,
        {
          ...example,
          id: 2,
          minute: 77,
          extraMinute: null,
          typeName: "Yellow Card",
          result: null,
          playerName: null,
          playerId: 99,
          relatedPlayerId: null,
          relatedPlayerName: null,
        },
      ],
    };
    const html = renderMatch(finished);
    const english = renderToStaticMarkup(
      createElement(MatchWorkspace, { fixture: finished, language: "en", initialAi: null }),
    );
    expect(english).toContain('href="/player/65?language=en"');
    expect(english).toContain('href="/player/78?language=en"');
    expect(html).toContain('href="/player/65"');
    expect(html).toContain('href="/player/78"');
    expect(html).not.toContain('href="/player/99"');
    expect(html).toContain("45+2′");
    expect(html).toContain("ทำประตู · United · 1-0");
    expect(html).toContain("United");
    expect(html.match(/ใบเหลือง/g)).toHaveLength(1);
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

it.each(["en", "th"] as const)(
  "links provider stats in lineups, separate from AI (%s)",
  (language) => {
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
    const html = renderToStaticMarkup(
      <MatchWorkspace fixture={detail} initialAi={null} initialTab="lineups" language={language} />,
    );
    expect(html).toContain(
      language === "en" ? "Player stats · API-Football" : "สถิตินักเตะ · API-Football",
    );
    expect(html).toContain("7.42");
    expect(html).toContain(
      language === "en"
        ? "77 min · 1 assist · 2 shots on target"
        : "77 นาที · 1 แอสซิสต์ · ยิงตรงกรอบ 2 ครั้ง",
    );
    expect(html).toContain(language === "en" ? "4 saves" : "เซฟ 4 ครั้ง");
    expect(html).toContain('href="/player/302' + (language === "en" ? "?language=en" : "") + '"');
    expect(html).not.toContain("AI player ratings");
  },
);
