// @vitest-environment jsdom
import type { NotificationPreferences } from "@goal-app/api-client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CommunityDashboard } from "./community-dashboard";

const api = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  feed: vi.fn(),
}));
vi.mock("@/components/community/use-community-user", () => ({ useCommunityUser: () => "fan" }));
vi.mock("@goal-app/api-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getNotificationPreferences: api.read,
  updateNotificationPreferences: api.save,
  getPersonalizedFootballFeed: api.feed,
  listMyFavorites: async () => ({ data: [] }),
  listMyMatchFollows: async () => ({ data: [] }),
  listMyNotifications: async () => ({ data: [], nextCursor: null }),
}));

const saved: NotificationPreferences = {
  aiContext: true,
  allowLiveDuringQuietHours: false,
  goal: true,
  halftimeFulltime: true,
  kickoffReminder: true,
  lineup: true,
  newsBreaking: false,
  quietHoursEnabled: true,
  quietHoursEnd: "07:30",
  quietHoursStart: "22:30",
  redCard: true,
  substitution: false,
  timezone: "Asia/Bangkok",
  trendingNews: false,
  yellowCard: false,
};
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.feed.mockReset().mockResolvedValue({ data: [] });
  api.read.mockReset().mockResolvedValue(saved);
  api.save.mockReset().mockImplementation(async (patch) => ({ ...saved, ...patch }));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function button(name: string) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent === name)!;
}
function field(id: string) {
  return document.getElementById(`community-${id}`)!;
}
async function timezone(value: string) {
  await act(async () => {
    const input = field("timezone");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("sends only edited values including false, trims timezone, and adopts the saved response", async () => {
  api.save.mockResolvedValueOnce({
    ...saved,
    goal: false,
    newsBreaking: true,
    timezone: "Asia/Tokyo",
  });
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  await timezone("  Asia/Tokyo  ");
  await act(async () => button("บันทึก").click());
  expect(api.save).toHaveBeenCalledExactlyOnceWith({ goal: false, timezone: "Asia/Tokyo" });
  expect(field("pref-newsBreaking").getAttribute("aria-checked")).toBe("true");
  expect(button("บันทึก").disabled).toBe(true);
});

it("does not save when inputs are unchanged or reverted", async () => {
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => button("บันทึก").click());
  await act(async () => field("quiet-hours").click());
  await act(async () => field("quiet-hours").click());
  await timezone("  Asia/Bangkok ");
  await act(async () => button("บันทึก").click());
  expect(api.save).not.toHaveBeenCalled();
  expect(button("บันทึก").disabled).toBe(true);
});

it("keeps edits after failed saves and partial reloads while merging fresh untouched fields", async () => {
  api.feed.mockRejectedValue(new Error("unavailable"));
  api.read
    .mockResolvedValueOnce(saved)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...saved, redCard: false, timezone: "Europe/London" });
  api.save.mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  await act(async () => button("บันทึก").click());
  expect(document.body.textContent).toContain("บันทึกการแจ้งเตือนไม่สำเร็จ");
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("false");
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("false");
  expect(field("pref-redCard").getAttribute("aria-checked")).toBe("false");
  expect((field("timezone") as HTMLInputElement).value).toBe("Europe/London");
  await act(async () => button("บันทึก").click());
  expect(api.save.mock.lastCall).toEqual([{ goal: false }]);
});

it("forgets reverted and externally acknowledged edits before the next refresh", async () => {
  api.feed.mockRejectedValue(new Error("unavailable"));
  api.read
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ ...saved, goal: false, redCard: false, timezone: "Europe/London" })
    .mockResolvedValueOnce(saved);
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  await act(async () => field("pref-redCard").click());
  await act(async () => field("pref-redCard").click());
  await timezone(" Asia/Bangkok ");
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-redCard").getAttribute("aria-checked")).toBe("false");
  expect((field("timezone") as HTMLInputElement).value).toBe("Europe/London");
  expect(button("บันทึก").disabled).toBe(true);
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("true");
  expect(api.save).not.toHaveBeenCalled();
});
