import type { FootballFixturePage, FootballFixturePageDataItem } from "@goal-app/api-client";
import { getDateKey, getBangkokDayWindow } from "@goal-app/config";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter } from "expo-router/testing-library";
import { Stack, useLocalSearchParams } from "expo-router";
import { AppState, Text } from "react-native";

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
function hourly(liveUpdatedAt: string | null): FootballFixturePage {
  return {
    ...empty,
    feed: {
      ...empty.feed!,
      issueCode: null,
      plan: "free",
      refreshSeconds: 3600,
      calendarUpdatedAt: new Date().toISOString(),
      liveUpdatedAt,
    },
  };
}
describe("Historical scores", () => {
  it.each<[string, string[]]>([
    ["/", ["ทั้งหมด", "สด", "จบแล้ว", "โปรแกรมถัดไป"]],
    ["/?language=en", ["All", "Live", "Finished", "Upcoming"]],
  ])(
    "keeps only the selected Home filter in the web primary colors on %s",
    async (initialUrl, labels) => {
      const screen = await renderRouter(routes, { initialUrl });
      for (const selected of labels) {
        await fireEvent.press(screen.getByRole("tab", { name: selected }));
        for (const name of labels) {
          const tab = screen.getByRole("tab", { name });
          expect(tab.props.accessibilityState.selected).toBe(name === selected);
          expect(tab.props.className.includes("bg-primary")).toBe(name === selected);
          expect(screen.getByText(name).props.className).toContain(
            name === selected ? "text-primary-foreground" : "text-foreground",
          );
        }
      }
    },
  );
  it("prefers the confirmed final score to an earlier snapshot of the same match", async () => {
    list
      .mockResolvedValueOnce({
        data: [
          {
            ...match,
            state: { id: 3, name: "Awaiting", code: null },
            homeScore: 0,
            scoreObservedAt: "2026-09-16T21:00:00Z",
          },
        ],
        nextCursor: null,
      })
      .mockResolvedValueOnce(history);
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText("FT")).toBeTruthy();
    expect(screen.getAllByText("Historical League")).toHaveLength(1);
    expect(screen.queryByText("Saved scores")).toBeNull();
  });
  it("keeps the more recent in-play score when the calendar and live strip arrive out of order", async () => {
    const first = { ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } };
    list
      .mockResolvedValueOnce({
        ...hourly(new Date(Date.now() - 60000).toISOString()),
        data: [first],
      })
      .mockResolvedValueOnce({
        ...hourly(new Date().toISOString()),
        data: [{ ...first, homeScore: 3, state: { id: 4, code: "2H", name: "Second half" } }],
      });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText("2H")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.queryByText("1H")).toBeNull();
    expect(screen.getAllByText("Historical League")).toHaveLength(1);
  });
  it("does not announce an empty day when the live check failed", async () => {
    list
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: [], nextCursor: null });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText(/Retry/)).toBeTruthy();
    expect(screen.queryByText("No fixtures for this period")).toBeNull();
  });
  it("shows today's results and early kickoffs alongside a saved live check, then filters on the server", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T15:00:00Z"));
    try {
      const saved = {
        ...match,
        id: 91,
        scoreObservedAt: "2026-12-31T14:30:00Z",
        state: { id: 3, name: "Awaiting", code: null },
        startsAt: "2026-12-31T14:00:00Z",
        league: { ...match.league, id: 91, name: "Earlier match" },
      };
      const final = { ...match, startsAt: "2026-12-31T12:00:00Z" };
      const next = {
        ...match,
        id: 11,
        startsAt: "2026-12-31T19:00:00Z",
        state: { id: 1, code: "NS", name: "Not started" },
        homeScore: null,
        awayScore: null,
      };
      list.mockImplementation(async (q) => ({
        data: q?.liveOnly
          ? [saved]
          : q?.status === "finished"
            ? [final]
            : q?.status === "upcoming"
              ? [next]
              : [final, next],
        nextCursor: null,
      }));
      const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
      expect(screen.getByText("Saved scores")).toBeTruthy();
      expect(screen.getByText("FT")).toBeTruthy();
      expect(screen.getByText("02:00")).toBeTruthy();
      expect(screen.getByText(/Tomorrow morning.*06:00/)).toBeTruthy();
      expect(screen.getAllByText("Historical League")).toHaveLength(2);
      expect(list.mock.calls[1]?.[0]).toMatchObject({
        from: "2026-12-30T17:00:00.000Z",
        to: "2026-12-31T22:59:59.999Z",
        order: "asc",
      });
      await fireEvent.press(screen.getByText("Finished"));
      expect(list.mock.lastCall?.[0]?.status).toBe("finished");
      expect(screen.queryByText("02:00")).toBeNull();
      expect(screen.queryByText("Saved scores")).toBeNull();
      await fireEvent.press(screen.getByText("Upcoming"));
      expect(list.mock.lastCall?.[0]).toMatchObject({
        status: "upcoming",
        from: "2026-12-31T15:00:00.000Z",
      });
      expect(screen.queryByText("FT")).toBeNull();
      await fireEvent.press(screen.getByText("Live"));
      expect(list.mock.lastCall?.[0]).toMatchObject({ liveOnly: true, includeLastKnown: true });
      expect(screen.getByText("Saved scores")).toBeTruthy();
      await fireEvent.press(screen.getByLabelText("Next day"));
      expect(list.mock.lastCall?.[0]?.liveOnly).toBeUndefined();
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-31T17:00:00.000Z");
    } finally {
      now.mockRestore();
    }
  });
  it("can load the calendar when Live is offline, retry a cursor and discard a stale page after switching filters", async () => {
    let complete!: (page: FootballFixturePage) => void;
    const pending = new Promise<FootballFixturePage>((resolve) => {
      complete = resolve;
    });
    list
      .mockRejectedValueOnce(new Error("live unavailable"))
      .mockResolvedValueOnce({ ...history, nextCursor: "more" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ data: [], nextCursor: null });
    const screen = await renderRouter(routes);
    expect(screen.getByText("Historical League")).toBeTruthy();
    await fireEvent.press(screen.getByText("โหลดเพิ่ม"));
    expect(screen.getByText("Historical League")).toBeTruthy();
    await fireEvent.press(screen.getByText("ลองโหลดเพิ่มอีกครั้ง"));
    expect(list.mock.lastCall?.[0]?.cursor).toBe("more");
    const signal = list.mock.lastCall?.[1]?.signal;
    await fireEvent.press(screen.getByText("โปรแกรมถัดไป"));
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      complete(history);
      await pending;
    });
    expect(screen.queryByText("Historical League")).toBeNull();
    expect(screen.getByText("ยังไม่มีโปรแกรมในช่วงนี้")).toBeTruthy();
  });
  it("moves Home to the new Bangkok day automatically but leaves an explicitly chosen past date alone", async () => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T16:59:55Z"));
    try {
      const screen = await renderRouter(routes);
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-30T17:00:00.000Z");
      clock.mockReturnValue(Date.parse("2026-12-31T17:00:10Z"));
      await act(async () => jest.advanceTimersByTimeAsync(30001));
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-31T17:00:00.000Z");
      await fireEvent.press(screen.getByText("เมื่อวาน"));
      clock.mockReturnValue(Date.parse("2027-01-01T17:00:10Z"));
      await act(async () => jest.advanceTimersByTimeAsync(30001));
      expect(list.mock.lastCall?.[0]?.from).toBe("2026-12-30T17:00:00.000Z");
    } finally {
      clock.mockRestore();
    }
  });
  it("expires a live calendar row and restores its live colors only after an updated response", async () => {
    const data = [{ ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } }];
    list.mockResolvedValueOnce({ ...hourly(new Date(Date.now() - 599000).toISOString()), data });
    const screen = await renderRouter(routes, { initialUrl: "/fixtures?language=en" });
    expect(screen.getByText("1H")).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(1100));
    expect(screen.getByText("Saved score")).toBeTruthy();
    expect(screen.getByText("2").props.className).toContain("text-foreground");
    list.mockResolvedValue({ ...hourly(new Date().toISOString()), data });
    await fireEvent.press(screen.getByText("Refresh fixtures"));
    expect(screen.getByText("1H").props.className).toContain("text-destructive");
  });
  it.each(["/fixtures?language=en", "/?language=en"])(
    "uses the web live badge and score colors on %s",
    async (initialUrl) => {
      list.mockResolvedValue({
        ...hourly(new Date().toISOString()),
        data: [{ ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } }],
      });
      const screen = await renderRouter(routes, { initialUrl });
      const calendar = initialUrl.startsWith("/fixtures");
      expect(screen.getByText("1H").props.className).toContain(
        calendar ? "text-destructive" : "text-primary",
      );
      if (calendar) expect(screen.getByText("1H").props.className).toContain("border-destructive");
      expect(screen.getByText("2").props.className).toContain(
        calendar ? "text-primary" : "text-foreground",
      );
    },
  );
  it.each(["/fixtures?language=en", "/fixtures"])(
    "stops highlighting the live score when updates fail on %s",
    async (initialUrl) => {
      list.mockResolvedValue({
        ...empty,
        data: [{ ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } }],
      });
      const screen = await renderRouter(routes, { initialUrl });
      expect(screen.queryByText("1H")).toBeNull();
      expect(
        screen.getByText(initialUrl.endsWith("en") ? "Saved score" : "สกอร์ที่บันทึกไว้").props
          .className,
      ).toContain("text-muted");
      expect(screen.getByText("2").props.className).toContain("text-foreground");
    },
  );
  it.each([
    ["/fixtures?language=en", "Penalties 0–3"],
    ["/", "จุดโทษ 0–3"],
  ])("shows confirmed penalty kicks separately on %s", async (path, label) => {
    const final = {
      ...match,
      state: { id: 5, name: "After penalties", code: "PEN" },
      homeScore: 1,
      awayScore: 1,
      shootout: { home: 0, away: 3 },
    };
    list.mockResolvedValue({ data: [final], nextCursor: null });
    const screen = await renderRouter(routes, { initialUrl: path });
    expect(await screen.findByText(label)).toBeTruthy();
    expect(screen.getAllByText("1")).toHaveLength(2);
  });
  it("does not render zeroes and invalid kickoff times on postponed and scheduled matches", async () => {
    const row = { ...match, homeScore: 0, awayScore: 0 };
    list.mockResolvedValue({
      data: [
        { ...row, state: { id: 10, code: "PST", name: "Postponed" } },
        {
          ...row,
          id: 11,
          startsAt: "2026-09-16T21:15:00Z",
          state: { id: 1, code: "NS", name: "Not started" },
        },
      ],
      nextCursor: null,
    });
    const screen = await renderRouter(routes, { initialUrl: "/fixtures?language=en" });
    expect(screen.getByText("Postponed")).toBeTruthy();
    expect(screen.getAllByText("17 Sept")).toHaveLength(1);
    expect(screen.getByText("04:15")).toBeTruthy();
    expect(screen.queryByText("03:15")).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
  });
  it("groups adjacent fixtures without hiding the next kickoff or grouping different rounds", async () => {
    const next = {
      ...match,
      id: 11,
      startsAt: "2026-09-16T21:15:00Z",
      state: { id: 1, code: "NS", name: "Not started" },
      homeScore: null,
      awayScore: null,
    };
    list.mockResolvedValue({
      data: [match, next, { ...next, id: 12, round: { id: 2, name: "Final" } }],
      nextCursor: null,
    });
    const screen = await renderRouter(routes, { initialUrl: "/fixtures?language=en" });
    expect(screen.getAllByText("Historical League")).toHaveLength(1);
    expect(screen.getByText("Historical League · Final")).toBeTruthy();
    expect(screen.getAllByText("04:15")).toHaveLength(2);
    expect(screen.getByText("FT")).toBeTruthy();
  });
  it.each(
    ["/", "/fixtures", "/live"].flatMap((path) => [
      [path, "1H", "en/10"],
      [path, "Historical League", "en/1/12"],
    ]),
  )(
    "opens the right destination from %s via %s in the selected language",
    async (path, label, expected) => {
      list.mockResolvedValue({
        data: [{ ...match, isLive: true, state: { id: 2, name: "First half", code: "1H" } }],
        nextCursor: null,
      });
      function Target() {
        const { language, fixtureId, leagueId, seasonId } = useLocalSearchParams();
        return <Text>{[language, fixtureId, leagueId, seasonId].filter(Boolean).join("/")}</Text>;
      }
      const screen = await renderRouter(
        { ...routes, "match/[fixtureId]": Target, "league/[leagueId]": Target },
        { initialUrl: path + "?language=en" },
      );
      if (path === "/") expect(screen.getByText(/Football today/)).toBeTruthy();
      await fireEvent.press(screen.getByText(label));
      expect(screen.getByText(expected)).toBeTruthy();
    },
  );
  beforeEach(() => {
    list.mockReset().mockResolvedValue(empty);
  });
  it.each(["/", "/live", "/?language=en", "/live?language=en"])(
    "shows recorded scores with individual times and keeps the match route at %s",
    async (initialUrl) => {
      const en = initialUrl.includes("language=en");
      const snapshot = {
        ...match,
        isLive: false,
        homeScore: 0,
        state: { id: 3, name: "รออัปเดตผล", code: null },
        scoreObservedAt: "2026-12-31T16:24:00Z",
      };
      list.mockResolvedValue({ ...hourly("2026-12-31T16:30:00Z"), data: [snapshot] });
      const screen = await renderRouter(
        {
          ...routes,
          "match/[fixtureId]": function Target() {
            return <Text>Match {useLocalSearchParams().fixtureId}</Text>;
          },
        },
        { initialUrl },
      );
      expect(list.mock.calls[0]?.[0]).toMatchObject({ liveOnly: true, includeLastKnown: true });
      expect(screen.getByText(en ? "Saved scores" : "สกอร์ที่บันทึกไว้")).toBeTruthy();
      expect(screen.getByText(/23:24/)).toBeTruthy();
      expect(screen.getByText("0")).toBeTruthy();
      expect(screen.queryByText(/^(LIVE NOW|HT|1H|FT|TODAY)$/)).toBeNull();
      if (initialUrl.startsWith("/live"))
        expect(screen.getByText(en ? "View latest results" : "ดูผลย้อนหลังล่าสุด")).toBeTruthy();
      await fireEvent.press(screen.getByText(/23:24/));
      expect(screen.getByText("Match 10")).toBeTruthy();
    },
  );
  it("replaces recorded scores with confirmed live data on the next poll", async () => {
    const snapshot = {
      ...match,
      scoreObservedAt: "2026-12-31T16:24:00Z",
      state: { id: 3, name: "รออัปเดตผล", code: null },
    };
    list
      .mockResolvedValueOnce({ ...hourly("2026-12-31T16:30:00Z"), data: [snapshot] })
      .mockResolvedValueOnce({
        ...hourly(new Date().toISOString()),
        data: [{ ...match, isLive: true, state: { id: 4, name: "Second half", code: "2H" } }],
      });
    const screen = await renderRouter(routes, { initialUrl: "/live" });
    expect(screen.getByText(/23:24/)).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(10_000));
    expect(screen.getByText("2H")).toBeTruthy();
    expect(screen.queryByText(/23:24|สกอร์ที่บันทึกไว้/)).toBeNull();
  });
  it("keeps an expired hourly live check on Home when the calendar has fresh upcoming games", async () => {
    list.mockResolvedValueOnce(hourly("2025-12-30T20:15:00Z")).mockResolvedValueOnce({
      ...hourly(new Date().toISOString()),
      data: [
        {
          ...match,
          state: { id: 1, name: "Not started", code: "NS" },
          homeScore: null,
          awayScore: null,
        },
      ],
    });
    const screen = await renderRouter(routes, { initialUrl: "/" });
    expect(screen.getByText("TODAY")).toBeTruthy();
    expect(screen.getByText("Historical League")).toBeTruthy();
    expect(screen.getByText(/ผลสดอาจล่าช้า/)).toBeTruthy();
    expect(screen.getByText(/ทุก 1 ชั่วโมง.*ตรวจผลสดล่าสุด.*31 ธ.ค. 2568.*03:15/)).toBeTruthy();
    expect(screen.queryByText("LIVE NOW")).toBeNull();
    expect(screen.queryByText("ยังไม่มีการแข่งขันวันนี้")).toBeNull();
  });
  it("avoids a false no-live claim and offers both today's fixtures and dated results while waiting for a new hourly observation", async () => {
    list.mockResolvedValue(hourly(new Date(Date.now() - 20 * 60000).toISOString()));
    const screen = await renderRouter(routes, { initialUrl: "/live" });
    expect(screen.getByText(/ตรวจผลสดล่าสุด/)).toBeTruthy();
    expect(screen.getByText(/ผลสดอาจล่าช้า/)).toBeTruthy();
    expect(screen.queryByText(/ยังไม่มีการแข่งขันสด|ทุก 10 วินาที/)).toBeNull();
    expect(screen.getByText("ดูผลย้อนหลังล่าสุด")).toBeTruthy();
    await fireEvent.press(screen.getByText("ดูโปรแกรมวันนี้"));
    expect(screen.getByText("MATCH CALENDAR")).toBeTruthy();
  });
  it.each(["/live", "/?language=en", "/fixtures?language=en"])(
    "shows the daily budget reset in Bangkok only for a daily limit on %s",
    async (initialUrl) => {
      const page = hourly("2026-12-31T16:30:00Z");
      list.mockResolvedValue({ ...page, feed: { ...page.feed!, issueCode: "daily_quota" } });
      const screen = await renderRouter(routes, { initialUrl });
      expect(
        screen.getAllByText(
          initialUrl.includes("language=en") ? /07:00.*Bangkok/ : /07:00.*เวลาไทย/,
        ).length,
      ).toBeGreaterThan(0);
      expect(screen.queryByText(/ไม่มีการแข่งขันสด|unavailable|ขัดข้อง/)).toBeNull();
      if (initialUrl === "/live") expect(screen.getByText(/ตรวจผลสดล่าสุด.*23:30/)).toBeTruthy();
    },
  );
  it("shows the actual hourly source cadence after a fresh check instead of promising ten-second updates", async () => {
    list.mockResolvedValue(hourly(new Date().toISOString()));
    const screen = await renderRouter(routes, { initialUrl: "/live" });
    expect(screen.getByText(/ทุก 1 ชั่วโมง.*ตรวจผลสดล่าสุด/)).toBeTruthy();
    expect(screen.queryByText(/ผลสดอาจล่าช้า|ทุก 10 วินาที/)).toBeNull();
    expect(screen.getByText(/ไม่พบการแข่งขันสดในการตรวจครั้งล่าสุด/)).toBeTruthy();
  });
  it.each(["/?language=en", "/live?language=en"])(
    "gives English visitors a dated status and recovery action at %s",
    async (initialUrl) => {
      list.mockResolvedValue(hourly("2025-12-30T20:15:00Z"));
      const screen = await renderRouter(routes, { initialUrl });
      expect(screen.getByText(/Live scores may be delayed/)).toBeTruthy();
      expect(screen.getByText(/hourly.*Last checked.*31 Dec 2025.*03:15/)).toBeTruthy();
      expect(screen.queryByText(/ยังไม่มีการแข่งขันวันนี้|ยังไม่มีการแข่งขันสด/)).toBeNull();
      await fireEvent.press(screen.getByText("View latest results"));
      expect(screen.getByText(/No results found in the past 365 days/)).toBeTruthy();
    },
  );
  it("keeps the hourly explanation without making up a timestamp on a yet-to-sync feed", async () => {
    list.mockResolvedValue(hourly(null));
    const screen = await renderRouter(routes, { initialUrl: "/live" });
    expect(screen.getByText(/ทุก 1 ชั่วโมง/)).toBeTruthy();
    expect(screen.getByText(/กำลังรอข้อมูล/)).toBeTruthy();
    expect(screen.queryByText(/ตรวจผลสดล่าสุด|Invalid Date|ยังไม่มีการแข่งขันสด/)).toBeNull();
  });
  it("keeps the selected language when opening saved results from a stale live feed", async () => {
    list
      .mockResolvedValueOnce(hourly(null))
      .mockResolvedValueOnce(history)
      .mockResolvedValueOnce(history);
    const screen = await renderRouter(routes, { initialUrl: "/live?language=en" });
    await fireEvent.press(screen.getByText("View latest results"));
    expect(screen.getByText("Previous results · 17 September 2026")).toBeTruthy();
    expect(screen.getByText("Historical League")).toBeTruthy();
  });
  it.each<[string, number]>([
    ["/live", 10000],
    ["/", 30000],
  ])("labels retained scores after a failed refresh on %s", async (initialUrl, interval) => {
    let first = true;
    list.mockImplementation(async (query) => {
      if (!query?.liveOnly) return { data: [], nextCursor: null };
      if (!first) throw new Error("offline");
      first = false;
      return {
        ...hourly(new Date().toISOString()),
        data: [{ ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } }],
      };
    });
    const screen = await renderRouter(routes, { initialUrl });
    expect(screen.getByText("Historical League")).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(interval);
    });
    expect(screen.queryByText(/^(● LIVE|LIVE NOW|First half|1H)$/)).toBeNull();
    expect(screen.getByText("Historical League")).toBeTruthy();
    expect(screen.getByText("ข้อมูลที่บันทึกไว้")).toBeTruthy();
  });
  it("recovers a hanging LIVE request and ignores its response after retry", async () => {
    let late!: (page: FootballFixturePage) => void;
    list
      .mockReturnValueOnce(
        new Promise((resolve) => {
          late = resolve;
        }),
      )
      .mockResolvedValueOnce({
        ...hourly(new Date().toISOString()),
        data: [{ ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } }],
      });
    const screen = await renderRouter(routes, { initialUrl: "/live?language=en" });
    const signal = list.mock.lastCall?.[1]?.signal;
    await act(async () => jest.advanceTimersByTimeAsync(20_001));
    expect(signal?.aborted).toBe(true);
    await fireEvent.press(screen.getByText("Retry"));
    expect(screen.getByText("Historical League")).toBeTruthy();
    await act(async () => late(empty));
    expect(screen.getByText("Historical League")).toBeTruthy();
    await screen.unmount();
  });
  it("stops LIVE reads in the background, then refreshes immediately on return", async () => {
    const app = jest.spyOn(AppState, "addEventListener").mockClear();
    try {
      list.mockReturnValueOnce(new Promise(() => {}));
      const screen = await renderRouter(routes, { initialUrl: "/live" });
      const signal = list.mock.lastCall?.[1]?.signal;
      const change = async (state: "active" | "background") =>
        act(async () => {
          for (const [name, listener] of [...app.mock.calls])
            if (name === "change") listener(state);
        });
      await change("background");
      expect(signal?.aborted).toBe(true);
      await act(async () => jest.advanceTimersByTimeAsync(32_000));
      expect(list).toHaveBeenCalledTimes(1);
      await change("active");
      expect(list).toHaveBeenCalledTimes(2);
      await screen.unmount();
    } finally {
      jest.restoreAllMocks();
    }
  });
  it("retains the previous LIVE score without live emphasis while the next update hangs", async () => {
    const snapshot = {
      ...hourly(new Date().toISOString()),
      data: [{ ...match, isLive: true, state: { id: 2, code: "1H", name: "First half" } }],
    };
    list
      .mockResolvedValueOnce(snapshot)
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(snapshot);
    const screen = await renderRouter(routes, { initialUrl: "/live?language=en" });
    await act(async () => jest.advanceTimersByTimeAsync(30_001));
    expect(screen.getByText("Historical League")).toBeTruthy();
    expect(screen.getByText("Saved score").props.className).toContain("text-muted");
    await act(async () => jest.advanceTimersByTimeAsync(10_000));
    expect(screen.queryByText("Saved score")).toBeNull();
    expect(screen.getByText("Historical League")).toBeTruthy();
    await screen.unmount();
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
      expect(lookup).toMatchObject({ limit: 1, order: "desc", status: "played" });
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
      await fireEvent.press(screen.getByText("วันนี้"));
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
    await fireEvent.press(screen.getByText("ล่วงหน้า 30 วัน"));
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
    await fireEvent.press(screen.getByText("ล่วงหน้า 30 วัน"));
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
    await fireEvent.press(screen.getByText("โหลดเพิ่ม"));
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
