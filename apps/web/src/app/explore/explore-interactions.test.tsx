// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ExplorePage from "./page";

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
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
  await act(async () => root.render(await ExplorePage()));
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
  await act(async () => root.render(await ExplorePage()));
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
  expect(document.querySelector('a[href="/team/7"]')).not.toBeNull();
});
