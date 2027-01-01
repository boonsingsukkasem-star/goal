import { watchVisibleData } from "./watch-visible-data";
import type {
  NotificationHistoryResponse as History,
  NotificationPreferences,
} from "./generated/models";

export const notificationPreferenceLabels = [
  ["goal", "ประตู", "Goals"],
  ["redCard", "ใบแดง", "Red cards"],
  ["halftimeFulltime", "พักครึ่ง / จบเกม", "Half-time and full-time"],
  ["kickoffReminder", "เตือนก่อนเริ่มแข่ง", "Kickoff reminder"],
  ["lineup", "รายชื่อผู้เล่น", "Lineups"],
  ["substitution", "เปลี่ยนตัว", "Substitutions"],
  ["yellowCard", "ใบเหลือง", "Yellow cards"],
  ["aiContext", "AI อธิบายบริบทเกม", "AI match context"],
  ["newsBreaking", "ข่าวด่วนฟุตบอล", "Breaking football news"],
  ["trendingNews", "ข่าวฟุตบอลมาแรง", "Trending football news"],
] as const satisfies ReadonlyArray<readonly [keyof NotificationPreferences, string, string]>;

export const englishNotificationStatusLabels = {
  pending: "Pending",
  queued: "Queued",
  sending: "Sending",
  sent: "Sent to notification service",
  failed: "Delivery failed",
  suppressed: "In-app only",
} satisfies Record<History["data"][number]["status"], string>;

export const notificationStatusLabels = {
  pending: "รอส่ง",
  queued: "รอส่ง",
  sending: "กำลังส่ง",
  sent: "ส่งให้ระบบแจ้งเตือนแล้ว",
  failed: "ส่งไปยังอุปกรณ์ไม่สำเร็จ",
  suppressed: "เฉพาะในแอป",
} satisfies Record<History["data"][number]["status"], string>;

export function confirmNotificationRead(current: History, id: string, readAt: string): History {
  const item = current.data.find((row) => row.id === id);
  if (!item || item.readAt) return current;
  return {
    ...current,
    data: current.data.map((row) => (row.id === id ? { ...row, readAt } : row)),
    ...(current.unreadCount !== undefined && { unreadCount: Math.max(0, current.unreadCount - 1) }),
  };
}

export function mergeNotificationHistory(
  current: History,
  page: History,
  cursor?: string,
): History {
  if (cursor !== undefined && cursor !== current.nextCursor) return current;
  const prior = new Map(current.data.map((item) => [item.id, item]));
  const fresh = page.data.map((item) => ({
    ...item,
    readAt: item.readAt ?? prior.get(item.id)?.readAt ?? null,
  }));
  const incoming = new Set(fresh.map((item) => item.id));
  if (cursor === undefined) {
    // A read can finish while the refresh is in flight. Keep that confirmation
    // in both the row and the server total, including when the page is complete.
    const confirmed = page.data.filter((row) => !row.readAt && prior.get(row.id)?.readAt).length;
    const total =
      page.unreadCount === undefined
        ? {}
        : { unreadCount: Math.max(0, page.unreadCount - confirmed) };
    // A refreshed first page replaces the entire range it covers, including withdrawals.
    if (!page.nextCursor) return { data: fresh, nextCursor: null, ...total };
    let tail = current.data.length;
    while (tail > 0 && !incoming.has(current.data[tail - 1]!.id)) tail--;
    // With no overlap the new cursor must fill a gap before the older loaded rows.
    const boundary = fresh.at(-1);
    const connected = boundary && prior.has(boundary.id);
    const older = current.data
      .slice(tail)
      .filter((item) => !boundary || Date.parse(item.createdAt) <= Date.parse(boundary.createdAt));
    return {
      data: [...fresh, ...older],
      ...total,
      nextCursor: connected ? current.nextCursor : page.nextCursor,
    };
  }
  // Keep server order within a millisecond, even when pages overlap.
  const overlap = current.data.findIndex((item) => incoming.has(item.id));
  const index = overlap < 0 ? current.data.length : overlap;
  const retained = current.data.slice(index).filter((item) => !incoming.has(item.id));
  return {
    ...current,
    data: [...current.data.slice(0, index), ...fresh, ...retained].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    ),
    nextCursor: page.nextCursor,
  };
}

// The dashboard owns the initial request. Only poll the inbox while it is visible.
export function watchNotificationHistory(
  active: boolean,
  request: (signal: AbortSignal) => Promise<History>,
  onPage: (page: History) => void,
  onFailure: () => void,
) {
  return watchVisibleData(active, request, onPage, onFailure, 30_000);
}
