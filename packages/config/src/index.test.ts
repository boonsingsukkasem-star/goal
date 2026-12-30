import { describe, expect, it } from "vitest";

import { canCheer, getLatestResultQuery, nextCheerBoundary } from "./index";

describe("football time windows", () => {
  it("bounds the latest completed match query to the preceding year", () => {
    const today = new Date("2026-12-30T15:00:00Z");
    expect(getLatestResultQuery(today)).toEqual({
      from: "2025-12-30T15:00:00.000Z",
      to: "2026-12-30T15:00:00.000Z",
      status: "finished",
      order: "desc",
      limit: 1,
    });
    expect(today.toISOString()).toBe("2026-12-30T15:00:00.000Z");
  });

  it("moves across both inclusive SQL cheer boundaries without another re-render", () => {
    const kickoff = "2026-12-30T12:00:00Z";
    const start = Date.parse("2026-12-29T12:00:00Z");
    const end = Date.parse("2026-12-31T00:00:00Z");
    expect(nextCheerBoundary(kickoff, start - 1)).toBe(start);
    expect(canCheer(kickoff, start - 1)).toBe(false);
    expect(canCheer(kickoff, start)).toBe(true);
    expect(nextCheerBoundary(kickoff, start)).toBe(end + 1);
    expect(canCheer(kickoff, end)).toBe(true);
    expect(canCheer(kickoff, end + 1)).toBe(false);
    expect(nextCheerBoundary(kickoff, end + 1)).toBeNull();
    expect(nextCheerBoundary("invalid", start)).toBeNull();
    expect(canCheer("invalid", start)).toBe(false);
  });
});
