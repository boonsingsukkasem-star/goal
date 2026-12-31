import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import LeaguePage from "./page";

const { getFootballLeague } = vi.hoisted(() => ({ getFootballLeague: vi.fn() }));
vi.mock("@/lib/api", () => ({ goalApi: () => ({ getFootballLeague }) }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/components/community/use-community-user", () => ({ useCommunityUser: () => null }));

describe("league standings", () => {
  it("uses the requested season for the entire page and links each alternative without prefetching", async () => {
    const seasons = [
      { id: 94, name: "2026", isCurrent: true },
      { id: 55, name: "2025", isCurrent: false },
    ];
    getFootballLeague.mockResolvedValue({
      league: { id: 8, name: "League" },
      season: seasons[1],
      seasons,
      fixtures: [],
      standings: [],
      standingsStatus: { state: "unsupported", checkedAt: "2026-10-03T17:30:00Z" },
    });
    const html = renderToStaticMarkup(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "8" }),
        searchParams: Promise.resolve({ seasonId: "55" }),
      }),
    );
    expect(getFootballLeague).toHaveBeenLastCalledWith(8, { seasonId: 55 });
    expect(html).toContain('href="/login?next=%2Fleague%2F8%3FseasonId%3D55"');
    expect(html).toContain('href="/league/8?seasonId=94"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("ผู้ให้บริการไม่รองรับ");
    expect(html).toContain('dateTime="2026-10-03T17:30:00Z"');
    expect(html).toContain("4 ต.ค.");
    const filtered = renderToStaticMarkup(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "8" }),
        searchParams: Promise.resolve({
          seasonId: "55",
          language: "en",
          q: "Premier League",
          types: "league",
        }),
      }),
    );
    expect(filtered).toContain(
      'href="/league/8?seasonId=94&amp;language=en&amp;q=Premier+League&amp;types=league"',
    );
    expect(filtered).toContain(
      "/login?next=" +
        encodeURIComponent("/league/8?seasonId=55&language=en&q=Premier+League&types=league"),
    );
  });

  it.each(
    ["00", "1e2", "0x12", "9007199254740993", ["42", "43"]].map((seasonId) => ({ seasonId })),
  )("offers a default season for malformed input $seasonId", async ({ seasonId }) => {
    getFootballLeague.mockClear();
    const html = renderToStaticMarkup(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "8" }),
        searchParams: Promise.resolve({ seasonId }),
      }),
    );
    expect(getFootballLeague).not.toHaveBeenCalled();
    expect(html).toContain("ไม่พบฤดูกาล");
    expect(html).toContain('href="/league/8"');
  });

  it("never presents a different season returned by an older API as the requested season", async () => {
    getFootballLeague.mockResolvedValue({
      league: { id: 8, name: "League" },
      season: { id: 94, name: "2026" },
      fixtures: [],
      standings: [],
    });
    const html = renderToStaticMarkup(
      await LeaguePage({
        params: Promise.resolve({ leagueId: "8" }),
        searchParams: Promise.resolve({ seasonId: "55" }),
      }),
    );
    expect(html).toContain("ไม่พบฤดูกาล");
    expect(html).not.toContain("2026");
  });

  it("offers recent results with team and match links without inventing official positions", async () => {
    getFootballLeague.mockResolvedValue({
      league: { id: 8, name: "League" },
      season: { id: 94, name: "2026" },
      standings: [],
      fixtures: [],
      standingsStatus: { state: "pending", checkedAt: null, refreshIssue: "quota" },
      formFixtures: [
        {
          id: 72,
          state: { code: "FT" },
          startsAt: "2026-09-10T09:00:00Z",
          homeScore: 0,
          awayScore: 1,
          participants: [
            { location: "away", winner: true, team: { name: "City", id: 10 } },
            { location: "home", winner: false, team: { name: "United", id: 11 } },
          ],
        },
      ],
    });
    const html = renderToStaticMarkup(
      await LeaguePage({ params: Promise.resolve({ leagueId: "8" }) }),
    );
    expect(html).toContain("โควตา");
    expect(html).toContain("ฟอร์มจากผลที่บันทึกไว้");
    expect(html).toContain('href="/match/72"');
    expect(html).toContain('href="/team/11"');
    expect(html).toContain("ชนะ");
    expect(html).not.toContain("<table");
  });

  it("marks cached standings when refresh fails, keeping zero values and the team link", async () => {
    getFootballLeague.mockResolvedValue({
      league: { id: 8, name: "Premier League" },
      season: { name: "2026" },
      fixtures: [],
      standingsStatus: { state: "error", checkedAt: "2026-09-20T12:00:00Z" },
      standings: [
        {
          groupName: "Group B",
          team: { name: "City", id: 10 },
          details: { PLAYED: 0, GOAL_DIFFERENCE: 0 },
          points: 0,
          position: 1,
        },
      ],
    });
    const html = renderToStaticMarkup(
      await LeaguePage({ params: Promise.resolve({ leagueId: "8" }) }),
    );
    expect(html).toContain("กำลังแสดงตารางคะแนนที่บันทึกไว้");
    expect(html).toContain("ลองโหลดตารางคะแนนอีกครั้ง");
    expect(html).toContain("Group B");
    expect(html).toContain('href="/team/10"');
    expect(html.match(/>0<\/td>/g)).toHaveLength(3);
  });
});
