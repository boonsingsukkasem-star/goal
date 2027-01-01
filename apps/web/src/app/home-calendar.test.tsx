// @vitest-environment jsdom
import { getFixtureRange } from "@goal-app/config";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FixturesBrowser } from "./fixtures/fixtures-browser";
import { HomeFixtureBoard } from "./home-fixture-board";
import { HomeScoreboard } from "./home-scoreboard";
import { FixtureCalendarRow } from "@/components/football/fixture-calendar-row";

const readAnalysis = vi.hoisted(() => vi.fn());
const list = vi.hoisted(() => vi.fn());
const browserApi = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-browser", () => ({ configureGoalBrowserApi: browserApi }));
vi.mock("@goal-app/api-client", () => ({
  listFootballFixtures: list,
  getAiMatchAnalysis: readAnalysis,
}));

const empty = { data: [], nextCursor: null };
const live = {
  id: 42,
  isLive: true,
  homeScore: 2,
  awayScore: 1,
  startsAt: "2026-12-31T16:00:00.000Z",
  state: { id: 2, code: "1H", name: "First Half" },
  seasonId: 2026,
  league: { id: 39, name: "Premier League", imageUrl: null },
  participants: [],
  name: "Home vs Away",
};
const outage = {
  plan: "paid" as const,
  refreshSeconds: 60,
  calendarFrom: null,
  calendarTo: null,
  calendarUpdatedAt: null,
  liveUpdatedAt: null,
  issueCode: "quota",
};
const archived = {
  ...live,
  id: 91,
  startsAt: "2026-11-17T19:30:00.000Z",
  isLive: false,
  state: { id: 5, code: "FT", name: "Full Time" },
};
const noFeed = { ...empty, feed: outage };
const hourly = {
  ...outage,
  plan: "free" as const,
  refreshSeconds: 3600,
  issueCode: null,
  liveUpdatedAt: "2026-12-31T16:30:00Z",
  calendarUpdatedAt: "2026-12-31T16:30:00Z",
};
const historical = { data: [archived], nextCursor: null };
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T16:59:55Z"));
  list.mockReset().mockResolvedValue(empty);
  browserApi.mockReset();
  readAnalysis.mockReset().mockResolvedValue({ analysis: null });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(node: ReactNode) {
  await act(async () => root.render(node));
}

it.each(["PST", "CANC", "TBD"])(
  "keeps an unconfirmed kickoff out of the calendar markup for %s",
  async (code) => {
    await render(
      <FixtureCalendarRow fixture={{ ...archived, state: { ...archived.state, code } }} />,
    );
    expect(document.querySelector("time[datetime]")).toBeNull();
    expect(document.querySelector("a")?.textContent).not.toContain("02:30");
  },
);

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === label || item.getAttribute("aria-label") === label,
  );
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
}

describe("match calendar interactions", () => {
  it.each(["Home", "Fixtures"])(
    "matches mobile live status and score colors in %s",
    async (page) => {
      const initial = { ...empty, data: [live] };
      await render(
        page === "Home" ? (
          <HomeFixtureBoard initial={initial} todayKey="2026-12-31" />
        ) : (
          <FixturesBrowser
            initial={initial}
            initialError={false}
            initialRange={getFixtureRange("today")}
          />
        ),
      );
      const link = document.querySelector('a[href="/match/42"]')!;
      const status = Array.from(link.querySelectorAll("span")).find(
        (el) => el.textContent === "ครึ่งแรก",
      );
      expect(
        status?.classList.contains(page === "Home" ? "text-primary" : "text-destructive"),
      ).toBe(true);
      if (page === "Fixtures") {
        expect(status?.classList.contains("border-destructive")).toBe(true);
        const score = link.querySelector("div.font-headline");
        expect(score?.textContent).toBe("2:1");
        expect(score?.classList.contains("text-primary")).toBe(true);
      }
    },
  );
  it("expires a live calendar row without losing the score or treating the daily schedule as stale", async () => {
    vi.setSystemTime(new Date("2026-12-31T16:39:59Z"));
    await render(
      <FixturesBrowser
        initial={{ ...empty, data: [live], feed: hourly }}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    const link = () => document.querySelector('a[href="/match/42"]')!;
    expect(link().querySelector(".animate-pulse")).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    expect(link().textContent).toContain("สกอร์ที่บันทึกไว้");
    expect(link().querySelector(".animate-pulse")).toBeNull();
    expect(document.body.textContent).not.toContain("24 ชั่วโมง");
    list.mockResolvedValue({
      ...empty,
      data: [live],
      feed: { ...hourly, liveUpdatedAt: new Date().toISOString() },
    });
    await click("โหลดตารางอีกครั้ง");
    expect(link().querySelector(".animate-pulse")).toBeTruthy();
  });
  it.each(["Home", "Fixtures"])(
    "retains the score without live indicators during outages in %s",
    async (page) => {
      const initial = { ...noFeed, data: [live] };
      await render(
        page === "Home" ? (
          <HomeFixtureBoard initial={initial} todayKey="2026-12-31" />
        ) : (
          <FixturesBrowser
            initial={initial}
            initialError={false}
            initialRange={getFixtureRange("today")}
          />
        ),
      );
      const link = document.querySelector('a[href="/match/42"]')!;
      expect(link.textContent).toContain("สกอร์ที่บันทึกไว้");
      expect(link.getAttribute("aria-label")).toContain("2–1");
      expect(link.textContent).not.toContain("ครึ่งแรก");
      expect(
        link.querySelector(
          ":scope > .text-primary,.text-destructive,.animate-pulse,.border-primary",
        ),
      ).toBeNull();
    },
  );
  it("displays separate shootout scores on Home and Fixtures, including the accessible result", async () => {
    const final = {
      ...live,
      isLive: false,
      homeScore: 1,
      awayScore: 1,
      state: { id: 8, code: "PEN", name: "After penalties" },
      shootout: { home: 5, away: 4 },
    };
    const page = { data: [final], nextCursor: null };
    const check = () => {
      const link = document.querySelector('a[href="/match/42"]');
      expect(link?.textContent).toContain("จุดโทษ 5–4");
      expect(link?.getAttribute("aria-label")).toContain("1–1");
      expect(link?.getAttribute("aria-label")).toContain("จุดโทษ 5–4");
    };
    await render(<HomeFixtureBoard initial={page} todayKey="2026-12-31" />);
    check();
    await render(
      <FixturesBrowser
        initial={page}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    check();
  });
  it("keeps the observation timestamp on a saved calendar score, including the machine-readable time", async () => {
    const snapshot = {
      ...live,
      isLive: false,
      scoreObservedAt: "2026-12-31T16:24:00Z",
      state: { id: 3, name: "รออัปเดตผล", code: null },
    };
    await render(
      <FixturesBrowser
        initial={{ data: [snapshot], nextCursor: null }}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    const time = document.querySelector('a[href="/match/42"] time');
    expect(time?.textContent).toMatch(/บันทึก.*23:24/);
    expect(time?.getAttribute("datetime")).toBe(snapshot.scoreObservedAt);
  });
  it("shows each recorded Bangkok time without claiming a live or final result, then replaces snapshots on refresh", async () => {
    vi.setSystemTime(new Date("2026-12-31T16:45:00Z"));
    const snapshot = {
      ...live,
      isLive: false,
      scoreObservedAt: "2026-12-31T16:24:00Z",
      state: { id: 3, name: "รออัปเดตผล", code: null },
      homeScore: 0,
    };
    await render(
      <HomeScoreboard
        initialLiveFixtures={[snapshot]}
        initialFixtures={[]}
        initialLiveFeed={hourly}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    const carousel = document.querySelector('section[aria-labelledby="live-now-title"]')!;
    expect(carousel.textContent).toContain("สกอร์ที่บันทึกไว้");
    expect(carousel.querySelector('a[href="/match/42"]')?.textContent).toContain("23:24");
    expect(carousel.textContent).not.toMatch(/Live Now|ครึ่งแรก|FT|ยังไม่มีการแข่งขันสด/);
    list.mockResolvedValue({
      ...empty,
      data: [live],
      feed: { ...hourly, liveUpdatedAt: "2026-12-31T16:45:00Z" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(list.mock.calls.some(([params]) => params.liveOnly && params.includeLastKnown)).toBe(
      true,
    );
    expect(carousel.textContent).toContain("ครึ่งแรก");
    expect(carousel.textContent).not.toContain("23:24");
  });
  it("shows dated scores on the live board, keeps access to finals, and clears them on filter changes", async () => {
    const saved = {
      ...live,
      isLive: false,
      state: { id: 3, name: "รออัปเดตผล", code: null },
      scoreObservedAt: "2026-12-31T16:28:00Z",
    };
    await render(
      <HomeFixtureBoard
        initial={{ ...empty, data: [saved], feed: hourly }}
        initialFilter="live"
        todayKey="2026-12-31"
      />,
    );
    expect(document.body.textContent).toContain("สกอร์ที่บันทึกไว้");
    expect(document.querySelector('a[href="/match/42"]')?.textContent).toContain("23:28");
    expect(document.body.textContent).toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    await click("ทั้งหมด");
    expect(document.body.textContent).not.toContain("23:28");
    await click("Live");
    expect(list.mock.lastCall?.[0]).toMatchObject({ liveOnly: true, includeLastKnown: true });
  });
  it("distinguishes the daily allowance from a connection failure, with Bangkok reset and last check times", async () => {
    const feed = { ...hourly, issueCode: "daily_quota" };
    await render(
      <HomeScoreboard
        initialFixtures={[]}
        initialFeed={feed}
        initialLiveFeed={feed}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    const live = document.querySelector('section[aria-labelledby="live-now-title"]')!;
    expect(live.textContent).toMatch(/07:00.*เวลาไทย/);
    expect(live.textContent).toMatch(/ตรวจล่าสุด.*23:30/);
    expect(live.textContent).not.toMatch(/เชื่อมต่อ Live Score ไม่สำเร็จ|ยังไม่มีการแข่งขันสด/);
    expect(live.textContent).toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(
      document.querySelector('section[aria-label="ผลบอลและโปรแกรมการแข่งขัน"]')?.textContent,
    ).toContain("07:00");
    list.mockResolvedValue({ ...empty, feed: outage });
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(live.textContent).not.toContain("07:00");
  });
  it("shows the time of the last hourly scan and a way to results until the next fresh poll", async () => {
    vi.setSystemTime(new Date("2026-12-31T16:45:00Z"));
    await render(
      <HomeScoreboard
        initialFeed={{ ...hourly, liveUpdatedAt: "2026-12-31T16:44:00Z" }}
        initialLiveFeed={hourly}
        initialFixtures={[]}
        initialLiveFixtures={[]}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    const carousel = document.querySelector('section[aria-labelledby="live-now-title"]')!;
    expect(carousel.textContent).toContain("23:30");
    expect(carousel.textContent).toContain("ทุก 1 ชั่วโมง");
    expect(carousel.textContent).not.toContain("ยังไม่มีการแข่งขันสด");
    expect(carousel.textContent).toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    list.mockResolvedValue({
      ...empty,
      feed: { ...hourly, liveUpdatedAt: "2026-12-31T16:45:00Z" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(carousel.textContent).toContain("ยังไม่มีการแข่งขันสด");
    expect(carousel.textContent).not.toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
  });

  it("distinguishes a stale live scan from a healthy daily calendar", async () => {
    await render(
      <HomeFixtureBoard
        initial={{ ...empty, feed: hourly }}
        initialFilter="live"
        todayKey="2026-12-31"
      />,
    );
    expect(document.body.textContent).not.toContain("ไม่มีการแข่งขันสดในช่วงนี้");
    expect(document.body.textContent).toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    list.mockResolvedValue({ ...empty, feed: hourly });
    await click("ทั้งหมด");
    expect(document.body.textContent).not.toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
  });

  it("offers saved results if a calendar has missed its daily sync without reporting a provider error", async () => {
    const feed = { ...hourly, calendarUpdatedAt: "2026-12-28T16:30:00Z" };
    await render(
      <FixturesBrowser
        initial={{ ...empty, feed }}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    expect(document.body.textContent).toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(document.body.textContent).not.toContain("ไม่มีการแข่งขันในช่วงนี้");
  });

  it.each(["live", "all"] as const)(
    "opens saved results from %s on the correct Bangkok day, once",
    async (filter) => {
      list.mockResolvedValue(historical);
      await render(
        <HomeFixtureBoard initial={noFeed} initialFilter={filter} todayKey="2026-12-31" />,
      );
      expect(list).not.toHaveBeenCalled();
      await click("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
      expect(browserApi).toHaveBeenCalledWith({ optionalAuth: true });
      expect(list.mock.calls[0]?.[0]).toMatchObject({
        status: "played",
        order: "desc",
        limit: 1,
        to: "2026-12-31T16:59:55.000Z",
      });
      expect(list.mock.calls[1]?.[0]).toMatchObject({
        from: "2026-11-17T17:00:00.000Z",
        to: "2026-11-18T16:59:59.999Z",
        status: "finished",
        order: "desc",
      });
      expect(document.querySelector("input")?.value).toBe("2026-11-18");
      expect(document.querySelector('[aria-pressed="true"]')?.textContent).toBe("จบแล้ว");
      expect(document.body.textContent).toContain("โควตา API-Football");
      expect(document.querySelector('a[href="/match/91"]')).not.toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(list).toHaveBeenCalledTimes(2);
      await click("Live");
      expect(list.mock.lastCall?.[0]).toMatchObject({ liveOnly: true });
      expect(document.querySelector("input")?.value).toBe("2027-01-01");
    },
  );

  it("lets a user retry missing or unavailable saved results, without overriding a newer selection", async () => {
    let finish!: (result: unknown) => void;
    list
      .mockResolvedValueOnce(empty)
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
    await render(<HomeFixtureBoard initial={noFeed} todayKey="2026-12-31" />);
    await click("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(document.body.textContent).toContain("ไม่พบผลการแข่งขันที่บันทึกไว้ใน 365 วัน");
    await click("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(document.body.textContent).toContain("ค้นหาผลการแข่งขันล่าสุดไม่สำเร็จ");
    await click("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    await click("พรุ่งนี้");
    expect(list.mock.calls[2]?.[1].signal.aborted).toBe(true);
    await act(async () => finish(historical));
    expect(list).toHaveBeenCalledTimes(4);
    expect(document.querySelector("input")?.value).toBe("2027-01-01");
    expect(document.querySelector('a[href="/match/91"]')).toBeNull();
  });

  it("keeps historical games out of the live carousel when opening them from its warning", async () => {
    list.mockResolvedValue(historical);
    await render(
      <HomeScoreboard
        initialFixtures={[]}
        initialLiveFixtures={[]}
        initialFeed={outage}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    const carousel = document.querySelector('section[aria-labelledby="live-now-title"]')!;
    const action = [...carousel.querySelectorAll("button")].find(
      (item) => item.textContent === "ดูผลการแข่งขันล่าสุดที่บันทึกไว้",
    );
    await act(async () => action!.click());
    expect(carousel.querySelector('a[href="/match/91"]')).toBeNull();
    expect(document.querySelector('a[href="/match/91"]')).not.toBeNull();
  });

  it("retries only the saved date after the day request fails and keeps it newest first", async () => {
    list
      .mockResolvedValueOnce(historical)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        data: [archived, { ...archived, id: 90, startsAt: "2026-11-17T17:20:00Z" }],
        nextCursor: null,
      });
    await render(<HomeFixtureBoard initial={noFeed} todayKey="2026-12-31" />);
    await click("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(document.body.textContent).toContain("โหลดการแข่งขันไม่สำเร็จ");
    expect(document.body.textContent).toContain("โควตา API-Football");
    await click("ลองอีกครั้ง");
    expect(list.mock.calls[2]?.[0]).toEqual(list.mock.calls[1]?.[0]);
    expect(
      [...document.querySelectorAll('a[href^="/match/"]')].map((link) => link.getAttribute("href")),
    ).toEqual(["/match/91", "/match/90"]);
  });

  it("does not offer the archive for a healthy empty schedule", async () => {
    await render(<HomeFixtureBoard initial={empty} todayKey="2026-12-31" />);
    expect(document.body.textContent).not.toContain("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(list).not.toHaveBeenCalled();
  });

  it("labels a dated archive separately from the three current fixtures ranges", async () => {
    list.mockResolvedValue(historical);
    await render(
      <FixturesBrowser
        initial={noFeed}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    await click("ดูผลการแข่งขันล่าสุดที่บันทึกไว้");
    expect(document.querySelector('time[datetime="2026-11-18"]')).not.toBeNull();
    expect(document.querySelector('[data-state="on"]')).toBeNull();
    expect(document.body.textContent).toContain("โควตา API-Football");
    expect(document.querySelector('a[href="/match/91"]')).not.toBeNull();
    await click("วันนี้");
    expect(list.mock.lastCall?.[0]).toMatchObject(getFixtureRange("today"));
  });

  it("leaves Live for other dates and returns to today on Live", async () => {
    await render(<HomeFixtureBoard initial={empty} initialFilter="live" todayKey="2026-12-31" />);
    await click("วันก่อนหน้า");
    expect(list.mock.lastCall?.[0]).toMatchObject({ from: "2026-12-29T17:00:00.000Z" });
    expect(list.mock.lastCall?.[0].liveOnly).toBeUndefined();
    await click("Live");
    expect(document.querySelector("input")?.value).toBe("2026-12-31");
    expect(list.mock.lastCall?.[0]).toMatchObject({ liveOnly: true });
  });

  it("retries the failed page rather than restarting at the beginning", async () => {
    list.mockRejectedValueOnce(new Error("unavailable"));
    await render(
      <HomeFixtureBoard initial={{ ...empty, nextCursor: "page-2" }} todayKey="2026-12-31" />,
    );
    await click("โหลดการแข่งขันเพิ่มเติม");
    await click("ลองอีกครั้ง");
    expect(list.mock.lastCall?.[0].cursor).toBe("page-2");
  });

  it("keeps the last live card available on failure and offers one retry alongside a link to all scores", async () => {
    await render(
      <HomeScoreboard
        initialFixtures={[]}
        initialLiveFixtures={[live]}
        initialLiveError
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    expect(document.querySelector('a[href="/match/42"]')).not.toBeNull();
    expect(document.querySelector('a[href="/match/42"]')?.textContent).toContain(
      "สกอร์ที่บันทึกไว้",
    );
    expect(document.querySelector('a[href="/live"]')).not.toBeNull();
    await click("ลองอีกครั้ง");
    expect(list.mock.lastCall?.[0]).toMatchObject({ liveOnly: true, limit: 6 });
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('a[href="/match/42"]')).toBeNull();
  });

  it("refreshes the calendar and cleans up an old date request on a quick change", async () => {
    await render(<HomeFixtureBoard initial={empty} todayKey="2026-12-31" />);
    let finish!: (result: unknown) => void;
    list.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await click("เมื่อวาน");
    await click("พรุ่งนี้");
    expect(list.mock.calls[0]?.[1]?.signal.aborted).toBe(true);
    await act(async () => finish({ data: [live], nextCursor: null }));
    expect(document.querySelector('a[href="/match/42"]')).toBeNull();
    expect(document.querySelector("input")?.value).toBe("2027-01-01");
  });

  it("includes today in the result and upcoming tabs and ignores late responses", async () => {
    await render(
      <FixturesBrowser
        initial={empty}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    let reject!: (error: Error) => void;
    list.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    await click("ย้อนหลัง 30 วัน");
    const results = list.mock.lastCall?.[0];
    await click("ล่วงหน้า 30 วัน");
    await act(async () => reject(new Error("outdated")));
    expect(document.body.textContent).not.toContain("โหลดโปรแกรมการแข่งขันไม่สำเร็จ");
    expect(results).toMatchObject({ status: "finished", to: "2026-12-31T16:59:59.999Z" });
    expect(list.mock.lastCall?.[0]).toMatchObject({
      status: "upcoming",
      from: "2026-12-31T16:59:55.000Z",
    });
  });

  it("rolls the active fixtures range over at Bangkok midnight", async () => {
    await render(
      <FixturesBrowser
        initial={empty}
        initialError={false}
        initialRange={getFixtureRange("today")}
      />,
    );
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(list.mock.lastCall?.[0]).toMatchObject(getFixtureRange("today"));
  });
});

describe("Match of the Day", () => {
  const scheduled = {
    ...live,
    isLive: false,
    homeScore: null,
    awayScore: null,
    state: { code: "NS", id: 1, name: "Not started" },
    startsAt: "2026-12-31T16:55:00Z",
  };
  const next = { ...scheduled, id: 43, startsAt: "2026-12-31T18:00:00Z" };
  const spotlight = () => document.querySelector("aside")!;
  const link = () => spotlight().querySelector("a")?.getAttribute("href");
  it("refreshes the AI link and context as the next game changes", async () => {
    vi.setSystemTime(new Date("2026-12-31T16:44:00Z"));
    list.mockImplementation(async (query) => ({ ...empty, data: query.liveOnly ? [] : [next] }));
    readAnalysis.mockImplementation(async (id) => ({
      fixtureId: id,
      analysis: {
        fixtureId: id,
        language: "th",
        generatedAt: "2026-12-31T16:20:00Z",
        momentum: [],
        explanation: { decidingFactors: ["Analysis " + id] },
      },
    }));
    await render(
      <HomeScoreboard
        initialFixtures={[scheduled]}
        initialLiveFixtures={[]}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    expect(link()).toBe("/match/42?tab=ai&language=th");
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(link()).toBe("/match/43?tab=ai&language=th");
    expect(spotlight().textContent).toContain("Analysis 43");
    expect(spotlight().textContent).not.toContain("Analysis 42");
    expect(spotlight().querySelector("time")?.dateTime).toBe("2026-12-31T16:20:00Z");
    expect(readAnalysis.mock.calls.filter(([id]) => id === 43)).toHaveLength(1);
  });
  it("shows the final score when live ends without reviving an old kickoff", async () => {
    vi.setSystemTime(new Date("2026-12-31T16:44:00Z"));
    const final = { ...live, isLive: false, state: archived.state };
    list.mockImplementation(async (query) => ({
      ...empty,
      data: query.liveOnly || query.status === "upcoming" ? [] : [final],
    }));
    await render(
      <HomeScoreboard
        initialFixtures={[live]}
        initialLiveFixtures={[live]}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(spotlight().textContent).toContain("FT");
    expect(spotlight().textContent).not.toContain("ครึ่งแรก");
    expect(link()).toBe("/match/42?tab=ai&language=th");
  });
  it("never shows a live phase in the spotlight when the live request fails", async () => {
    await render(
      <HomeScoreboard
        initialFixtures={[live]}
        initialLiveError
        initialLiveFixtures={[live]}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    expect(spotlight().textContent).toContain("สกอร์ที่บันทึกไว้");
    expect(spotlight().textContent).not.toContain("ครึ่งแรก");
  });
  it("drops yesterday's pick at Bangkok midnight and ignores historical selections", async () => {
    await render(
      <HomeScoreboard
        initialFixtures={[next]}
        initialLiveFixtures={[]}
        news={[]}
        todayKey="2026-12-31"
      />,
    );
    expect(link()).toBe("/match/43?tab=ai&language=th");
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(link()).toBeUndefined();
    list.mockResolvedValue(historical);
    await click("เมื่อวาน");
    expect(link()).toBeUndefined();
  });
});

it("rejects a late AI response and uses the latest minute without inventing a team share", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:44:00Z"));
  const newer = {
    ...live,
    id: 44,
    participants: [{ location: "away", team: { id: 84, name: "United" } }],
  };
  let id = 43;
  list.mockImplementation(async ({ liveOnly }) => ({
    ...empty,
    data: liveOnly ? [{ ...newer, id }] : [],
  }));
  let resolveOld!: (value: unknown) => void;
  const insight = (fixtureId: number) => ({
    fixtureId,
    analysis: {
      fixtureId,
      language: "th",
      generatedAt: "2026-12-31T16:45:00Z",
      explanation: { decidingFactors: ["Context " + fixtureId] },
      momentum: [
        { teamId: 84, minute: 48, intensity: 82 },
        { teamId: 84, minute: 17, intensity: 70 },
      ],
    },
  });
  readAnalysis.mockImplementation(async (fixtureId) =>
    fixtureId === 43
      ? new Promise((resolve) => {
          resolveOld = resolve;
        })
      : insight(fixtureId),
  );
  await render(
    <HomeScoreboard
      initialFixtures={[]}
      initialLiveFixtures={[live]}
      news={[]}
      todayKey="2026-12-31"
    />,
  );
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  id = 44;
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(readAnalysis.mock.calls[0]![2].signal.aborted).toBe(true);
  await act(async () => resolveOld(insight(43)));
  expect(document.querySelector("aside")?.textContent).toContain("Context 44");
  expect(document.body.textContent).not.toContain("Context 43");
  for (const target of ["aside", 'section[aria-labelledby="live-now-title"]']) {
    const area = document.querySelector(target)!;
    expect(area.textContent).toContain("United · 48′ · 82/100");
    expect(area.querySelector('[style*="width: 82%"]')).not.toBeNull();
    expect(area.querySelector('[style*="width: 18%"]')).toBeNull();
  }
});
it("removes a cached live card as soon as today's board confirms the final", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:44:00Z"));
  const final = { ...live, isLive: false, state: archived.state };
  list.mockResolvedValue({ ...empty, data: [final] });
  await render(
    <HomeScoreboard
      initialFixtures={[live]}
      initialLiveFixtures={[live]}
      initialLiveFeed={{ ...hourly, liveUpdatedAt: "2026-12-31T16:43:00Z" }}
      news={[]}
      todayKey="2026-12-31"
    />,
  );
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(document.querySelector("aside")?.textContent).toContain("FT");
  expect(
    document.querySelector('section[aria-labelledby="live-now-title"] a[href="/match/42"]'),
  ).toBeNull();
});

it.each([null, 909])("skips team momentum when the team is not identified (%s)", async (teamId) => {
  const insight = {
    fixtureId: live.id,
    keyFactor: "Key fact",
    generatedAt: "2026-12-31T16:00:00Z",
    momentum: { teamId, intensity: 92, minute: 7, explanation: "Unverified side" },
  };
  await render(
    <HomeScoreboard
      initialFixtures={[live]}
      aiInsights={{ 42: insight }}
      todayKey="2026-12-31"
      news={[]}
    />,
  );
  expect(document.querySelector("aside")?.textContent).toContain("Key fact");
  expect(document.body.textContent).not.toContain("92/100");
  expect(document.querySelector('[style*="width: 92%"]')).toBeNull();
});
it("uses a refreshed score for the same live fixture before the hourly carousel poll", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:44:00Z"));
  const feed = { ...hourly, liveUpdatedAt: "2026-12-31T16:43:00Z" };
  list.mockResolvedValue({
    ...empty,
    data: [{ ...live, state: { id: 2, code: "2H", name: "Second Half" }, homeScore: 3 }],
    feed: { ...feed, liveUpdatedAt: "2026-12-31T16:44:00Z" },
  });
  await render(
    <HomeScoreboard
      initialFixtures={[live]}
      initialLiveFixtures={[live]}
      initialLiveFeed={feed}
      initialFeed={feed}
      news={[]}
      todayKey="2026-12-31"
    />,
  );
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  for (const selector of ["aside", 'section[aria-labelledby="live-now-title"]'])
    expect(document.querySelector(selector)?.textContent).toContain("ครึ่งหลัง");
});
