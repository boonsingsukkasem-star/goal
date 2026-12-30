import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import LeaguePage from "./page";

const { getFootballLeague } = vi.hoisted(() => ({ getFootballLeague: vi.fn() }));
vi.mock("@/lib/api", () => ({ goalApi: () => ({ getFootballLeague }) }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("@/components/community/favorite-button", () => ({ FavoriteButton: () => null }));

describe("league standings", () => {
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
    expect(html).toContain("Group B");
    expect(html).toContain('href="/team/10"');
    expect(html.match(/>0<\/td>/g)).toHaveLength(3);
  });
});
