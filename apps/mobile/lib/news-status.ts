import type { NewsArticlePage } from "@goal-app/api-client";

export function newsWarning(
  status: NewsArticlePage["feedStatus"],
  hasItems: boolean,
  trending: boolean,
) {
  if (status !== "stale" && status !== "unavailable") return null;
  const title = trending ? "ข่าวมาแรง" : "ข่าวล่าสุด";
  return (
    title + (hasItems ? "ยังไม่อัปเดต กำลังแสดงข่าวที่บันทึกไว้" : "ไม่พร้อมให้บริการชั่วคราว")
  );
}
