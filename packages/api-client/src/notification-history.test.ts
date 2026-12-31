import { afterEach, expect, it, vi } from "vitest";
import type { NotificationHistoryResponse as History } from "./generated/models";
import {
  confirmNotificationRead,
  mergeNotificationHistory,
  watchNotificationHistory,
} from "./notification-history";

const empty: History = { data: [], nextCursor: null };
const item = (id: string): History["data"][number] => ({
  id,
  title: id,
  body: "",
  fixtureId: null,
  category: "goal",
  status: "sent",
  readAt: null,
  createdAt: "2026-12-31T00:00:00.000Z",
});

afterEach(() => {
  vi.useRealTimers();
});

it("keeps the whole-inbox count through paging and subtracts a confirmed read only once", () => {
  const readAt = "2026-12-31T02:00:00.000Z";
  const head = { data: [{ ...item("a"), readAt }], nextCursor: "next", unreadCount: 2 };
  const history = mergeNotificationHistory(empty, head);
  expect(history.unreadCount).toBe(2);
  const more = mergeNotificationHistory(history, { data: [item("b")], nextCursor: "last" }, "next");
  expect(more.unreadCount).toBe(2);
  const read = confirmNotificationRead(more, "b", readAt);
  expect(read.unreadCount).toBe(1);
  expect(confirmNotificationRead(read, "b", readAt)).toBe(read);
  expect(confirmNotificationRead(read, "absent", readAt)).toBe(read);
  const late = mergeNotificationHistory(read, {
    data: [item("a"), item("b")],
    nextCursor: "last",
    unreadCount: 3,
  });
  expect(late.unreadCount).toBe(1);
  expect(mergeNotificationHistory(late, { ...empty, unreadCount: 0 })).toEqual({
    ...empty,
    unreadCount: 0,
  });
});

it("falls back to visible rows when an old server or a failed count omits the total", () => {
  const current = { data: [item("a")], nextCursor: "older", unreadCount: 4 };
  const next = mergeNotificationHistory(current, { data: [item("a")], nextCursor: "older" });
  expect(next.unreadCount).toBeUndefined();
  expect(
    confirmNotificationRead(next, "a", "2026-12-31T02:00:00.000Z").unreadCount,
  ).toBeUndefined();
});

it("removes expired or retracted rows when the refreshed inbox is complete", () => {
  const readAt = "2026-12-31T02:00:00.000Z";
  const current = {
    data: [item("withdrawn"), { ...item("still-visible"), readAt }, item("old")],
    nextCursor: "stale",
  };
  const latest = mergeNotificationHistory(current, {
    data: [item("still-visible")],
    nextCursor: null,
  });
  expect(latest).toEqual({ data: [{ ...item("still-visible"), readAt }], nextCursor: null });
  expect(mergeNotificationHistory(latest, empty)).toEqual(empty);
  expect(mergeNotificationHistory(latest, { data: [item("old")], nextCursor: null }, "stale")).toBe(
    latest,
  );
});

it("prunes missing alerts in the refreshed range and retains older loaded pages", () => {
  const current = {
    data: [item("gone"), item("a"), item("also-gone"), item("b"), item("older")],
    nextCursor: "older-page",
  };
  const updated = mergeNotificationHistory(current, {
    data: [item("new"), item("a"), item("b")],
    nextCursor: "page-two",
  });
  expect(updated.data.map((row) => row.id)).toEqual(["new", "a", "b", "older"]);
  expect(updated.nextCursor).toBe("older-page");
});

it("keeps server ordering within a millisecond and ignores stale pagination", () => {
  const current = { data: [item("z")], nextCursor: "a" };
  const update = mergeNotificationHistory(current, {
    data: [item("a"), item("z")],
    nextCursor: "b",
  });
  expect(update.data.map((row) => row.id)).toEqual(["a", "z"]);
  expect(update.nextCursor).toBe("a");
  const gap = mergeNotificationHistory(update, { data: [item("n")], nextCursor: "gap" });
  expect(mergeNotificationHistory(gap, empty, "a")).toBe(gap);
  const filled = mergeNotificationHistory(
    gap,
    { data: [item("g"), item("a"), item("z")], nextCursor: null },
    "gap",
  );
  expect(filled.data.map((row) => row.id)).toEqual(["n", "g", "a", "z"]);
});

it("aborts pending requests and drops late results on account changes", async () => {
  vi.useFakeTimers();
  let finish!: (page: History) => void;
  const request = vi.fn(
    (_signal: AbortSignal) =>
      new Promise<History>((resolve) => {
        finish = resolve;
      }),
  );
  const apply = vi.fn(),
    failed = vi.fn();
  const watcher = watchNotificationHistory(true, request, apply, failed);
  const pending = watcher.refresh();
  watcher.stop();
  expect(request.mock.calls[0]?.[0].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  finish(empty);
  await pending;
  expect(apply).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});

it("folds concurrent foreground notifications into one catch-up request and recovers from timeouts", async () => {
  vi.useFakeTimers();
  let finish!: (page: History) => void;
  const request = vi.fn(
    (_signal: AbortSignal) =>
      new Promise<History>((resolve) => {
        finish = resolve;
      }),
  );
  const apply = vi.fn(),
    failed = vi.fn();
  const watcher = watchNotificationHistory(true, request, apply, failed);
  const first = watcher.refresh();
  await watcher.refresh();
  await watcher.refresh();
  expect(request).toHaveBeenCalledTimes(1);
  finish(empty);
  await first;
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(20000);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[1]?.[0].aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(10000);
  expect(request).toHaveBeenCalledTimes(3);
  watcher.setActive(false);
  await vi.advanceTimersByTimeAsync(60000);
  expect(request).toHaveBeenCalledTimes(3);
  watcher.stop();
});
