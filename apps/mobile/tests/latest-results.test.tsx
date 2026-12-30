import type { FootballFixturePage, FootballFixturePageDataItem } from "@goal-app/api-client";
import { getDateKey, getBangkokDayWindow } from "@goal-app/config";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter } from "expo-router/testing-library";
import { Stack } from "expo-router";

import { goalApi } from "@/lib/api";
import HomeScreen from "../app/index";
import FixturesScreen from "../app/fixtures";
import LiveScreen from "../app/live";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listFootballFixtures: jest.fn(),
    listTrendingFootballNews: jest.fn(async () => ({ data: [], nextCursor: null })),
  },
}));

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false, animation: "none" }} />,
  index: HomeScreen,
  fixtures: FixturesScreen,
  live: LiveScreen,
};
const match: FootballFixturePageDataItem = {
  id: 10,
  name: "United vs City",
  seasonId: 12,
  state: { id: 5, name: "Full time", code: "FT" },
  participants: [],
  isLive: false,
  homeScore: 2,
  awayScore: 1,
  league: { name: "Historical League", id: 1, imageUrl: null },
  startsAt: "2026-09-16T20:15:00Z",
};
const empty: FootballFixturePage = {
  data: [],
  nextCursor: null,
  feed: {
    issueCode: "plan",
    plan: "paid",
    refreshSeconds: 60,
    calendarFrom: null,
    calendarTo: null,
    calendarUpdatedAt: null,
    liveUpdatedAt: null,
  },
};
const history: FootballFixturePage = { data: [match], nextCursor: null };
const list = jest.mocked(goalApi.listFootballFixtures);
describe("Historical scores", () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue(empty);
  });
  it.each(["/", "/live", "/fixtures"])(
    "opens the latest finished Bangkok day from %s only on request",
    async (initialUrl) => {
      const screen = await renderRouter(routes, { initialUrl });
      const button = await screen.findByText("ดูผลย้อนหลังล่าสุด");
      expect(list.mock.calls.some(([p]) => p?.limit === 1)).toBe(false);
      list.mockResolvedValueOnce(history).mockResolvedValueOnce(history);
      await fireEvent.press(button);
      expect(await screen.findByText("Historical League")).toBeTruthy();
      expect(screen.getByText(/ผลการแข่งขันย้อนหลัง · 17 กันยายน 2569/)).toBeTruthy();
      const lookup = list.mock.calls.find(([p]) => p?.limit === 1)?.[0];
      expect(lookup).toMatchObject({ limit: 1, order: "desc", status: "finished" });
      expect(Date.parse(lookup!.to!) - Date.parse(lookup!.from!)).toBe(365 * 86400000);
      expect(list.mock.lastCall?.[0]).toMatchObject({
        ...getBangkokDayWindow("2026-09-17"),
        order: "desc",
        status: "finished",
      });
      await fireEvent.press(screen.getByLabelText("วันก่อนหน้า"));
      expect(list.mock.lastCall?.[0]).toMatchObject({
        ...getBangkokDayWindow("2026-09-16"),
        status: "finished",
      });
      await fireEvent.press(screen.getByText("TODAY"));
      expect(list.mock.lastCall?.[0]).toMatchObject(getBangkokDayWindow(getDateKey()));
      expect(screen.queryByText("Historical League")).toBeNull();
    },
  );
  it("reports an empty archive and a failed lookup separately without ongoing fallback polling", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/live" });
    const button = screen.getByText("ดูผลย้อนหลังล่าสุด");
    await fireEvent.press(button);
    expect(screen.getByText(/ไม่พบผลการแข่งขันย้อนหลังในช่วง 365 วัน/)).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30000);
    });
    expect(list.mock.calls.filter(([p]) => p?.limit === 1)).toHaveLength(1);
    list.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText("ดูผลย้อนหลังล่าสุด"));
    expect(screen.getByText(/โหลดผลย้อนหลังไม่ได้/)).toBeTruthy();
  });
  it("ignores the late history response after changing the calendar tab", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/fixtures" });
    let resolve!: (value: FootballFixturePage) => void;
    const pending = new Promise<FootballFixturePage>((done) => {
      resolve = done;
    });
    list.mockReturnValueOnce(pending);
    await fireEvent.press(screen.getByText("ดูผลย้อนหลังล่าสุด"));
    await fireEvent.press(screen.getByText("UPCOMING"));
    await act(async () => {
      resolve(history);
      await pending;
    });
    expect(list.mock.lastCall?.[0]?.status).toBe("upcoming");
    expect(screen.queryByText(/ผลการแข่งขันย้อนหลัง ·/)).toBeNull();
  });
  it("discards a pending calendar request when its tab was left", async () => {
    let resolve!: (value: FootballFixturePage) => void;
    const pending = new Promise<FootballFixturePage>((done) => {
      resolve = done;
    });
    list.mockReturnValueOnce(pending).mockResolvedValueOnce(empty);
    const screen = await renderRouter(routes, { initialUrl: "/fixtures" });
    await fireEvent.press(screen.getByText("UPCOMING"));
    await act(async () => {
      resolve(history);
      await pending;
    });
    expect(list.mock.lastCall?.[0]?.status).toBe("upcoming");
    expect(screen.queryByText("Historical League")).toBeNull();
  });
  it("keeps loaded pages on a cursor failure and retries exactly that cursor", async () => {
    list
      .mockResolvedValueOnce({ ...history, nextCursor: "next-page" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        data: [{ ...match, id: 11, league: { ...match.league, name: "Next league" } }],
        nextCursor: null,
      });
    const screen = await renderRouter(routes, { initialUrl: "/fixtures" });
    await fireEvent.press(screen.getByText("LOAD MORE"));
    expect(screen.getByText("Historical League")).toBeTruthy();
    await fireEvent.press(screen.getByText(/โหลดไม่สำเร็จ · ลองใหม่/));
    expect(list.mock.calls.map(([query]) => query?.cursor)).toEqual([
      undefined,
      "next-page",
      "next-page",
    ]);
    expect(screen.getByText("Historical League")).toBeTruthy();
    expect(screen.getByText("Next league")).toBeTruthy();
  });
});
