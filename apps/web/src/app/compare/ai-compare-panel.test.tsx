import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AiComparePanel, pendingComparison, recentTeamFixtures } from "./ai-compare-panel";

describe("AiComparePanel", () => {
  it("renders the authenticated feature boundary and both comparison modes", () => {
    const html = renderToStaticMarkup(createElement(AiComparePanel));

    expect(html).toContain("Player vs Player · Team vs Team");
    expect(html).toContain("เข้าสู่ระบบเพื่อใช้ AI Compare");
    expect(html).toContain('href="/login?next=/compare"');
  });
});

describe("pending comparison", () => {
  const team = {
    entityType: "team",
    id: 1,
    founded: null,
    imageUrl: null,
    shortCode: null,
    name: "First",
  };
  const saved = { left: team, right: { ...team, id: 2, name: "Second" }, savedAt: 1_000 };
  it("restores both selections when returning from login", () => {
    expect(pendingComparison(JSON.stringify(saved), 1_500)).toEqual({
      left: saved.left,
      right: saved.right,
      language: "th",
    });
  });
  it("ignores expired, invalid, or duplicate selections", () => {
    expect(pendingComparison(JSON.stringify(saved), 2_000_000)).toBeNull();
    expect(pendingComparison(JSON.stringify({ ...saved, right: team }), 1_500)).toBeNull();
    expect(pendingComparison("not-json", 1_500)).toBeNull();
  });
  it("shows only the five latest completed matches in reverse chronology", () => {
    const fixtures = ["FT", "FT", "PEN", "AET", "FT", "FT", "NS", "2H"].map((code, index) => ({
      id: index,
      startsAt: new Date(index * 86400_000).toISOString(),
      state: { code },
    }));
    expect(recentTeamFixtures(fixtures as never).map((fixture) => fixture.id)).toEqual([
      5, 4, 3, 2, 1,
    ]);
  });
});
