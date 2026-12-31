import { describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import { goalApi } from "@/lib/api";
import { fixtureRefreshMs, fixtureLabel, feedWarning } from "@/lib/fixture-status";
import FixturesScreen from "../app/fixtures";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listFootballFixtures: jest.fn(async () => ({
      data: [],
      nextCursor: null,
      feed: { issueCode: "plan" },
    })),
  },
}));

describe("FixturesScreen", () => {
  it("rolls Today forward at Bangkok midnight without resetting manual dates", async () => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T16:59:50Z"));
    const list = jest.mocked(goalApi.listFootballFixtures);
    try {
      const screen = await renderRouter({ index: FixturesScreen });
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-30T17:00:00.000Z");
      clock.mockReturnValue(Date.parse("2026-12-31T17:00:02Z"));
      await act(async () => jest.advanceTimersByTimeAsync(15001));
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-31T17:00:00.000Z");
      await fireEvent.press(screen.getByLabelText("วันก่อนหน้า"));
      clock.mockReturnValue(Date.parse("2027-01-01T17:00:02Z"));
      await act(async () => jest.advanceTimersByTimeAsync(15001));
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-30T17:00:00.000Z");
    } finally {
      clock.mockRestore();
    }
  });
  it("shows stale provider states and rechecks them until a terminal result arrives", () => {
    const pending = { isLive: false, state: { code: null, name: "รออัปเดตผล", id: 1 } };
    expect(fixtureLabel(pending)).toBe("รออัปเดตผล");
    expect(fixtureRefreshMs(pending)).toBe(60_000);
    expect(fixtureRefreshMs({ ...pending, source: "archived" })).toBeNull();
    expect(fixtureRefreshMs({ ...pending, isLive: true })).toBe(10_000);
    expect(fixtureRefreshMs({ ...pending, state: { ...pending.state, code: "FT" } })).toBeNull();
  });

  it("does not mistake an expired live snapshot for a healthy empty match list", () => {
    const feed = {
      plan: "paid" as const,
      refreshSeconds: 60,
      calendarFrom: null,
      calendarTo: null,
      calendarUpdatedAt: null,
      liveUpdatedAt: new Date(Date.now() - 11 * 60_000).toISOString(),
      issueCode: null,
    };
    expect(feedWarning(feed, true)).toMatch(/ผลสดอาจล่าช้า/);
    expect(feedWarning({ ...feed, liveUpdatedAt: new Date().toISOString() }, true)).toBeNull();
    const missed = {
      ...feed,
      calendarUpdatedAt: new Date(Date.now() - 25 * 3600_000).toISOString(),
    };
    expect(feedWarning(missed)).toContain("24 ชั่วโมง");
    expect(feedWarning(missed, false, true)).toContain("24 hours");
    expect(feedWarning({ ...feed, calendarUpdatedAt: new Date().toISOString() })).toBeNull();
    const gap = {
      ...feed,
      calendarUpdatedAt: new Date().toISOString(),
      missingCalendarDates: ["2026-12-03"],
    };
    expect(feedWarning(gap)).toContain("ยังตรวจโปรแกรมไม่ครบ");
    expect(feedWarning(gap, false, true)).toContain("Some dates");
  });

  it("keeps the same upcoming cutoff as web across pagination and can refresh it", async () => {
    const list = jest.mocked(goalApi.listFootballFixtures);
    const screen = await renderRouter(
      { fixtures: FixturesScreen },
      { initialUrl: "/fixtures?language=en" },
    );
    expect(await screen.findByText("TODAY")).toBeTruthy();
    const now = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T08:30:00Z"));
    try {
      list.mockResolvedValueOnce({ data: [], nextCursor: "more" });
      await fireEvent.press(screen.getByText("UPCOMING"));
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-31T08:30:00.000Z");
      now.mockReturnValue(Date.parse("2026-12-31T08:36:00Z"));
      await fireEvent.press(await screen.findByText("LOAD MORE"));
      expect(list.mock.lastCall?.[0]).toMatchObject({
        cursor: "more",
        from: "2026-12-31T08:30:00.000Z",
      });
      await fireEvent.press(screen.getByText("UPCOMING"));
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-31T08:36:00.000Z");
    } finally {
      now.mockRestore();
    }
  });
  it("distinguishes provider outages from empty days and filters by match state", async () => {
    const screen = await renderRouter({ index: FixturesScreen });
    await waitFor(() => expect(screen.getByText(/API-Football/)).toBeTruthy());
    expect(screen.queryByText("ไม่มีการแข่งขันในช่วงนี้")).toBeNull();
    await fireEvent.press(screen.getByText("ย้อนหลัง 30 วัน"));
    await waitFor(() =>
      expect(jest.mocked(goalApi.listFootballFixtures).mock.lastCall?.[0]).toEqual(
        expect.objectContaining({ status: "finished", order: "desc" }),
      ),
    );
    await fireEvent.press(screen.getByText("ล่วงหน้า 30 วัน"));
    await waitFor(() =>
      expect(jest.mocked(goalApi.listFootballFixtures).mock.lastCall?.[0]).toEqual(
        expect.objectContaining({ status: "upcoming", order: "asc" }),
      ),
    );
  });
});
