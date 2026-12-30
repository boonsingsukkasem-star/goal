import type {
  FootballFixtureDetail,
  FootballFixturePage,
  FootballFixturePageDataItem,
} from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";

type FixtureState = Pick<FootballFixturePageDataItem, "state" | "isLive">;

export function fixtureLabel({ state, isLive }: FixtureState) {
  if (isLive) return state.code || state.name || "LIVE";
  if (state.code === "NS") return null;
  if (state.code === "TBD") return "รอยืนยันเวลา";
  return state.code || state.name || "รออัปเดตผล";
}

export function fixtureRefreshMs({
  state,
  isLive,
  source,
}: FixtureState & Pick<FootballFixtureDetail, "source">) {
  if (source === "archived") return null;
  if (isLive) return 10_000;
  if (!state.code || ["NS", "TBD", "INT", "SUSP"].includes(state.code)) return 60_000;
  return null;
}

export function feedWarning(feed: FootballFixturePage["feed"], live = false) {
  if (feed === undefined) return null;
  if (!feed) return "ยังไม่ทราบสถานะการอัปเดตผลฟุตบอล ข้อมูลอาจไม่ครบ";
  const updatedAt = live ? feed.liveUpdatedAt : feed.calendarUpdatedAt;
  if (!feed.issueCode) {
    if (!updatedAt) return "กำลังรอข้อมูลจากผู้ให้บริการผลฟุตบอล";
    if (!live || Date.now() - Date.parse(updatedAt) < 10 * 60_000) return null;
    return "ผลสดอาจล่าช้า กำลังรอข้อมูลล่าสุดจากผู้ให้บริการ";
  }
  const warning =
    feed.issueCode === "plan"
      ? "API-Football ยังไม่อนุญาตให้ดึงข้อมูล ข้อมูลอาจไม่ครบ"
      : feed.issueCode === "quota"
        ? "โควตาอัปเดตผลฟุตบอลหมด ข้อมูลอาจล่าช้า"
        : "ระบบอัปเดตผลฟุตบอลขัดข้องชั่วคราว ข้อมูลอาจล่าช้า";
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
