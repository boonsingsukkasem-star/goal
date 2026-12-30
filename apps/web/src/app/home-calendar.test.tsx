// @vitest-environment jsdom
import { getFixtureRange } from "@goal-app/config";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FixturesBrowser } from "./fixtures/fixtures-browser";
import { HomeFixtureBoard } from "./home-fixture-board";
import { HomeScoreboard } from "./home-scoreboard";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ goalApi: () => ({ listFootballFixtures: list }) }));
vi.mock("@/lib/api-browser", () => ({ configureGoalBrowserApi: vi.fn() }));
vi.mock("@goal-app/api-client", () => ({ listFootballFixtures: list }));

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
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T16:59:55Z"));
  list.mockReset().mockResolvedValue(empty);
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

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === label || item.getAttribute("aria-label") === label,
  );
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
}

describe("match calendar interactions", () => {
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
