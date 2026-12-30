import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { canCheer } from "@goal-app/config";
import { MatchCommunityPanel } from "./match-community-panel";

describe("MatchCommunityPanel", () => {
  it("renders the anonymous aggregate boundary and signed-in actions", () => {
    const html = renderToStaticMarkup(
      createElement(MatchCommunityPanel, {
        fixtureId: 42,
        startsAt: "2020-01-01T02:00:00Z",
        teams: [
          { id: 101, name: "Home FC" },
          { id: 102, name: "Away FC" },
        ],
      }),
    );

    expect(html).toContain("แสดงเฉพาะยอดรวม");
    expect(html).toContain("เปิดให้เชียร์ตั้งแต่ 24 ชั่วโมงก่อนแข่ง");
    expect(html).toContain("Home FC");
    expect(html).toContain("Away FC");
    expect(html).toContain('href="/login?next=/match/42"');
    expect(html).not.toContain("userId");
  });
});

describe("cheer window", () => {
  it("uses the same inclusive window as cheer_for_fixture", () => {
    const start = "2026-12-30T00:00:00Z";
    const now = Date.parse(start);
    expect(canCheer(start, now - 24 * 3_600_000 - 1)).toBe(false);
    expect(canCheer(start, now - 24 * 3_600_000)).toBe(true);
    expect(canCheer(start, now + 12 * 3_600_000)).toBe(true);
    expect(canCheer(start, now + 12 * 3_600_000 + 1)).toBe(false);
  });
});
