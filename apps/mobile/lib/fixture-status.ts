import type { FootballFixturePage } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";

export function feedWarning(feed: FootballFixturePage["feed"], live = false) {
  if (!feed?.issueCode) return null;
  const warning =
    feed.issueCode === "plan"
      ? "API-Football ยังไม่อนุญาตให้ดึงข้อมูล ข้อมูลอาจไม่ครบ"
      : feed.issueCode === "quota"
        ? "โควตาอัปเดตผลฟุตบอลหมด ข้อมูลอาจล่าช้า"
        : "ระบบอัปเดตผลฟุตบอลขัดข้องชั่วคราว ข้อมูลอาจล่าช้า";
  const updatedAt = live ? feed.liveUpdatedAt : feed.calendarUpdatedAt;
  if (!updatedAt) return warning;
  return (
    warning +
    " · อัปเดตล่าสุด " +
    new Date(updatedAt).toLocaleString("th-TH", {
      timeZone: defaultTimeZone,
      dateStyle: "short",
      timeStyle: "short",
    })
  );
}
