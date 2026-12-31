import { watchVisibleData } from "./watch-visible-data";
import type { NotificationHistoryResponse as History } from "./generated/models";

export const notificationStatusLabels = {
  pending: "รอส่ง",
  queued: "รอส่ง",
  sending: "กำลังส่ง",
  sent: "ส่งให้ระบบแจ้งเตือนแล้ว",
  failed: "ส่งไปยังอุปกรณ์ไม่สำเร็จ",
  suppressed: "เฉพาะในแอป",
} satisfies Record<History["data"][number]["status"], string>;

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
    // A refreshed first page replaces the entire range it covers, including withdrawals.
    if (!page.nextCursor) return { data: fresh, nextCursor: null };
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
      nextCursor: connected ? current.nextCursor : page.nextCursor,
    };
  }
  // Keep server order within a millisecond, even when pages overlap.
  const overlap = current.data.findIndex((item) => incoming.has(item.id));
  const index = overlap < 0 ? current.data.length : overlap;
  const retained = current.data.slice(index).filter((item) => !incoming.has(item.id));
  return {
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
