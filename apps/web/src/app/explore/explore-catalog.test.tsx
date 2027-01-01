import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ExploreCatalog } from "./explore-catalog";

describe("ExploreCatalog", () => {
  it("distinguishes same-name teams using recent league results without assigning a nationality", () => {
    const html = renderToStaticMarkup(
      createElement(ExploreCatalog, {
        initial: ["England", "Belarus"].map((country, i) => ({
          entityType: "team" as const,
          id: i + 1,
          name: "Arsenal",
          founded: null,
          shortCode: null,
          imageUrl: null,
          recentLeague: { name: "Premier League", country },
        })),
      }),
    );
    expect(html).toContain("ลีกล่าสุด · Premier League · Belarus");
    expect(html).toContain("ลีกล่าสุด · Premier League · England");
    expect(html).toContain('href="/team/1"');
    expect(html).toContain('href="/team/2"');
  });
  it("renders a typed catalog result with a stable profile route", () => {
    const html = renderToStaticMarkup(
      createElement(ExploreCatalog, {
        initial: [
          {
            entityType: "team" as const,
            country: "England",
            founded: 1892,
            id: 8,
            imageUrl: null,
            name: "Liverpool",
            shortCode: "LIV",
          },
        ],
      }),
    );
    expect(html).toContain("Liverpool");
    expect(html).toContain("England");
    expect(html).toContain('href="/team/8"');
    expect(html.match(/ดูทั้งหมด/g)).toHaveLength(3);
    expect(html).toContain('aria-label="ดูลีกทั้งหมด"');
    expect(html).toContain('aria-label="ดูสโมสรทั้งหมด"');
    expect(html).toContain('aria-label="ดูนักเตะทั้งหมด"');
  });
});

it.each([true, false])(
  "distinguishes identically named players on visible and accessible cards (English %s)",
  (en) => {
    const html = renderToStaticMarkup(
      createElement(ExploreCatalog, {
        en,
        initial: ["Fulham", "Antigua GFC"].map((recentSquad, i) => ({
          entityType: "player" as const,
          id: i + 1,
          displayName: "A. Robinson",
          imageUrl: null,
          dateOfBirth: null,
          recentSquad,
        })),
      }),
    );
    for (const team of ["Fulham", "Antigua GFC"]) {
      const detail = en ? "Last recorded squad · " + team : "มีชื่อล่าสุดกับ " + team;
      expect(html).toContain(detail);
      expect(html).toContain(
        'aria-label="' + (en ? "View player" : "ดูข้อมูลนักเตะ") + " A. Robinson · " + detail + '"',
      );
    }
  },
);
