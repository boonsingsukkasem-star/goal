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
  const incoming = new Set(page.data.map((item) => item.id));
  const overlap = current.data.findIndex((item) => incoming.has(item.id));
  // Refresh from the head. If we missed an entire page, use its cursor to fill the gap.
  // Preserve server order for timestamps that lost sub-millisecond precision in transit.
  const index = cursor === undefined ? 0 : overlap < 0 ? current.data.length : overlap;
  const ordered = [...current.data.slice(0, index), ...page.data, ...current.data.slice(index)];
  const rows = new Map(ordered.map((item) => [item.id, item]));
  for (const item of page.data) {
    rows.set(item.id, { ...item, readAt: item.readAt ?? prior.get(item.id)?.readAt ?? null });
  }
  return {
    data: [...rows.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    nextCursor: cursor === undefined && overlap >= 0 ? current.nextCursor : page.nextCursor,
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
