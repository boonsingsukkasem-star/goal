// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ExplorePage from "./page";
import ExploreError from "./error";

const explore = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("@/lib/api", () => ({ goalApi: () => ({ exploreFootballCatalog: explore }) }));
vi.mock("@/lib/api-browser", () => ({ configureGoalBrowserApi: vi.fn() }));
vi.mock("@goal-app/api-client", () => ({ exploreFootballCatalog: explore }));
const team = {
  entityType: "team",
  id: 7,
  name: "River FC",
  imageUrl: null,
  founded: null,
  shortCode: null,
};
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  explore.mockReset().mockResolvedValue({ data: [] });
  window.history.replaceState(null, "", "/explore");
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps a Thai search in the profile link and offers English spelling for unknown names", async () => {
  await act(async () => root.render(await ExplorePage({})));
  const input = document.querySelector("input")!;
  expect(document.body.textContent).toContain("แมนยู");
  async function type(q: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, q);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(310));
  }
  explore.mockResolvedValueOnce({ data: [{ ...team, name: "Manchester United" }] });
  await type("แมนยู");
  expect(explore.mock.lastCall?.[0].q).toBe("แมนยู");
  const link = document.querySelector<HTMLAnchorElement>('a[href^="/team/7"]')!;
  expect(new URL(link.href).searchParams.get("q")).toBe("แมนยู");
  await type("ไม่พบทีมนี้");
  expect(document.body.textContent).toContain("ลองใช้ชื่อภาษาอังกฤษ");
});

it("keeps available sections visible and retries only the failed category", async () => {
  explore
    .mockResolvedValueOnce({ data: [] })
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce({
      data: [
        { id: 44, entityType: "player", displayName: "Leo", imageUrl: null, dateOfBirth: null },
      ],
    })
    .mockResolvedValueOnce({ data: [team] });
  await act(async () => root.render(await ExplorePage({})));
  expect(document.querySelector('a[href="/player/44"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("ยังไม่มีข้อมูลสโมสร");
  const retry = document.querySelector<HTMLButtonElement>(
    'button[aria-label="ลองโหลดสโมสรอีกครั้ง"]',
  );
  await act(async () => retry!.click());
  expect(explore).toHaveBeenCalledTimes(4);
  expect(explore.mock.lastCall?.[0]).toMatchObject({ types: "team" });
  expect(document.querySelector('a[href="/team/7"]')).not.toBeNull();
  expect(document.querySelector('a[href="/player/44"]')).not.toBeNull();
});

it("keeps the latest text search and category when an earlier request settles later", async () => {
  await act(async () => root.render(await ExplorePage({})));
  let finish!: (value: unknown) => void;
  explore
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ data: [team] });
  const input = document.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "River");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(310));
  const clubs = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Clubs",
  );
  await act(async () => clubs!.click());
  await act(async () => vi.advanceTimersByTimeAsync(310));
  await act(async () => finish({ data: [] }));
  expect(explore.mock.lastCall?.[0]).toMatchObject({ types: "team", q: "River" });
  expect(window.location.search).toBe("?q=River&types=team");
  expect(document.querySelector('a[href="/team/7?q=River&types=team"]')).not.toBeNull();
});

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === label,
  );
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

it("restores a search and retries the same cursor, deduplicating only within entity type", async () => {
  explore.mockImplementation(async ({ q, cursor }) => {
    if (!q) return { data: [] };
    if (!cursor) return { data: [team], nextCursor: "next-pg" };
    return {
      data: [team, { entityType: "player", id: 7, displayName: "River Junior" }],
      nextCursor: null,
    };
  });
  await act(async () =>
    root.render(await ExplorePage({ searchParams: Promise.resolve({ q: "River" }) })),
  );
  await act(async () => vi.advanceTimersByTimeAsync(320));
  expect(document.querySelector("input")?.value).toBe("River");
  expect(document.querySelector('a[href="/team/7?q=River"]')).toBeTruthy();
  explore.mockRejectedValueOnce(new Error("offline"));
  await click("โหลดเพิ่มเติม");
  expect(document.body.textContent).toContain("River FC");
  expect(document.body.textContent).toContain("โหลดข้อมูลเพิ่มเติมไม่สำเร็จ");
  await click("ลองใหม่");
  const calls = explore.mock.calls.filter(([params]) => params.cursor);
  expect(calls.map(([params]) => params)).toEqual(
    Array(2).fill({ q: "River", types: "league,team,player", limit: 30, cursor: "next-pg" }),
  );
  expect(document.querySelectorAll('a[href="/team/7?q=River"]')).toHaveLength(1);
  expect(document.querySelector('a[href="/player/7?q=River"]')).toBeTruthy();
  expect(document.body.textContent).not.toContain("โหลดเพิ่มเติม");
});

it("keeps partial data visible, retries a degraded search, and ignores late pages after changing filters", async () => {
  let finish!: (value: unknown) => void;
  explore.mockImplementation(async ({ types, limit }) => {
    if (limit !== 30) return { data: [] };
    if (types === "team")
      return { data: [team], message: "แสดงผลจากข้อมูลที่บันทึกไว้", unavailableTypes: ["team"] };
    return { data: [{ entityType: "player", id: 44, displayName: "Leo" }] };
  });
  await act(async () =>
    root.render(await ExplorePage({ searchParams: Promise.resolve({ types: "team" }) })),
  );
  await act(async () => vi.advanceTimersByTimeAsync(320));
  expect(document.body.textContent).toContain("แสดงผลจากข้อมูลที่บันทึกไว้");
  expect(document.body.textContent).toContain("River FC");
  explore.mockResolvedValueOnce({ data: [team], nextCursor: "more" });
  await click("ลองใหม่");
  await act(async () => vi.advanceTimersByTimeAsync(320));
  expect(document.body.textContent).not.toContain("แสดงผลจากข้อมูลที่บันทึกไว้");
  explore.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await click("โหลดเพิ่มเติม");
  await click("Players");
  await act(async () => vi.advanceTimersByTimeAsync(320));
  await act(async () => finish({ data: [team], nextCursor: null }));
  expect(document.body.textContent).toContain("Leo");
  expect(document.body.textContent).not.toContain("River FC");
  expect(window.location.search).toBe("?types=player");
});

it("recovers available sections on a full catalog outage without reloading the browser", async () => {
  explore.mockRejectedValue(new Error("offline"));
  await act(async () => root.render(await ExplorePage({})));
  explore.mockImplementation(async ({ types }) => {
    if (types === "player") throw new Error("still offline");
    return { data: types === "team" ? [team] : [] };
  });
  await click("ลองใหม่");
  expect(document.body.textContent).toContain("River FC");
  expect(document.body.textContent).toContain("โหลดข้อมูลนักเตะไม่สำเร็จ");
});

it("keeps the saved-data notice across page loads and also identifies missing entity types", async () => {
  await act(async () => root.render(await ExplorePage({})));
  explore
    .mockResolvedValueOnce({
      data: [team],
      message: "แสดงผลจากข้อมูลที่บันทึกไว้",
      unavailableTypes: ["player"],
      nextCursor: "more",
    })
    .mockResolvedValueOnce({
      data: [{ ...team, id: 8 }],
      nextCursor: null,
      message: null,
      unavailableTypes: ["player"],
    });
  const input = document.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "River");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(320));
  expect(document.body.textContent).toContain("โหลดข้อมูลได้ไม่ครบ · นักเตะ");
  await click("โหลดเพิ่มเติม");
  expect(document.body.textContent).toContain("แสดงผลจากข้อมูลที่บันทึกไว้");
  expect(document.body.textContent).toContain("โหลดข้อมูลได้ไม่ครบ · นักเตะ");
});

it("makes the whole preview card a single named link for each entity", async () => {
  const league = {
    entityType: "league",
    id: 8,
    name: "National league",
    imageUrl: null,
    shortCode: null,
    type: null,
  };
  const player = {
    entityType: "player",
    id: 44,
    displayName: "Alex",
    imageUrl: null,
    dateOfBirth: null,
  };
  explore
    .mockResolvedValueOnce({ data: [league] })
    .mockResolvedValueOnce({ data: [team] })
    .mockResolvedValueOnce({ data: [player] });
  await act(async () => root.render(await ExplorePage({})));
  for (const [href, title] of [
    ["/team/7", "River FC"],
    ["/league/8", "National league"],
    ["/player/44", "Alex"],
  ]) {
    const anchor = document.querySelector(`a[href="${href}"]`)!;
    expect(anchor.textContent).toContain(title);
    expect(anchor.querySelector("[data-slot=card]")).toBeTruthy();
    expect(anchor.querySelector("button,a")).toBeNull();
  }
});

it("does not show a false empty landing section when one category reports an outage without throwing", async () => {
  explore
    .mockResolvedValueOnce({ data: [] })
    .mockResolvedValueOnce({ data: [], unavailableTypes: ["team"] })
    .mockResolvedValueOnce({ data: [] });
  await act(async () => root.render(await ExplorePage({})));
  expect(document.body.textContent).toContain("โหลดข้อมูลสโมสรไม่สำเร็จ");
  explore.mockResolvedValueOnce({ data: [team] });
  await click("ลองใหม่");
  expect(document.body.textContent).toContain("River FC");
});

it("re-fetches a failed server segment on retry", async () => {
  const retry = vi.fn();
  await act(async () => root.render(<ExploreError retry={retry} error={new Error("offline")} />));
  await click("ลองใหม่");
  expect(retry).toHaveBeenCalledOnce();
});

it("renders the requested results on the server without fetching unrelated previews or repeating the request", async () => {
  explore.mockResolvedValueOnce({
    data: [team],
    message: "แสดงผลจากข้อมูลที่บันทึกไว้",
    unavailableTypes: ["player"],
    nextCursor: "p2",
  });
  const page = await ExplorePage({
    searchParams: Promise.resolve({ language: "en", q: "River", types: "team" }),
  });
  expect(explore.mock.calls).toEqual([[{ limit: 30, types: "team", q: "River" }]]);
  await act(async () => root.render(page));
  expect(document.querySelector('a[href="/team/7?language=en&q=River&types=team"]')).toBeTruthy();
  expect(document.body.textContent).toContain("Showing saved results");
  await act(async () => vi.advanceTimersByTimeAsync(310));
  expect(explore).toHaveBeenCalledTimes(1);
  await click("Load more");
  expect(document.body.textContent).toContain("Players");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Players");
  await click("All");
  expect(window.location.search).toBe("?language=en&q=River");
  await act(async () => vi.advanceTimersByTimeAsync(310));
  expect(document.body.textContent).not.toContain("River FC");
});

it("retries a failed initial category and loads the three previews only on returning to All", async () => {
  explore.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ data: [team] });
  await act(async () =>
    root.render(
      await ExplorePage({ searchParams: Promise.resolve({ types: "team", language: "en" }) }),
    ),
  );
  await click("Retry");
  expect(document.querySelector('a[href="/team/7?language=en&types=team"]')).toBeTruthy();
  explore
    .mockResolvedValueOnce({ data: [] })
    .mockResolvedValueOnce({ data: [team] })
    .mockRejectedValueOnce(new Error("offline"));
  await click("All");
  expect(explore).toHaveBeenCalledTimes(5);
  expect(document.querySelector('a[href="/team/7?language=en"]')).toBeTruthy();
  expect(document.querySelector('button[aria-label="Retry players"]')).toBeTruthy();
  expect(window.location.search).toBe("?language=en");
});

it("skips requests for incomplete shared searches", async () => {
  await act(async () =>
    root.render(await ExplorePage({ searchParams: Promise.resolve({ q: "x", language: "en" }) })),
  );
  expect(explore).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("at least 2");
});
