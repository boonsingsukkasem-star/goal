import type {
  FootballFixtureDetail,
  FootballFixturePage,
  FootballFixturePageDataItem,
} from "@goal-app/api-client";
import { dailyScoreLimitNotice, defaultTimeZone, matchStateName } from "@goal-app/config";
export { matchTime } from "@goal-app/config";

type FixtureState = Pick<FootballFixturePageDataItem, "state" | "isLive">;

export function fixtureLabel({ state, isLive }: FixtureState, en = false) {
  if (isLive) return state.code || state.name || "LIVE";
  if (state.code === "NS") return null;
  if (["TBD", "PST", "CANC", "SUSP", "INT", "ABD", "AWD", "WO"].includes(state.code ?? ""))
    return matchStateName(state.code, en);
  if (en && !state.code) return "Awaiting result";
  return state.code || state.name || "รออัปเดตผล";
}

export function matchStatus(fixture: FootballFixtureDetail, en: boolean, offline: boolean) {
  const { state, isLive, elapsed } = fixture;
  if (isLive && offline) return en ? "Saved score" : "สกอร์ที่บันทึกไว้";
  if (isLive && elapsed != null && ["1H", "2H", "ET", "LIVE"].includes(state.code ?? ""))
    return String(elapsed) + "′ LIVE";
  return matchStateName(state.code, en);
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

type Feed = FootballFixturePage["feed"];

export function liveCheckInfo(feed: Feed, en = false) {
  if (!feed) return null;
  const hourly =
    feed.issueCode !== "daily_quota" && feed.plan === "free" && feed.refreshSeconds === 3600;
  const checked = feed.liveUpdatedAt;
  const stale = checked && Date.now() - Date.parse(checked) >= 10 * 60_000;
  if (!hourly && feed.issueCode !== "daily_quota" && (!stale || feed.issueCode)) return null;
  const cadence = hourly
    ? en
      ? "Live scores update about hourly"
      : "ผลสดอัปเดตประมาณทุก 1 ชั่วโมง"
    : null;
  const when =
    checked && Number.isFinite(Date.parse(checked))
      ? (en ? "Last checked " : "ตรวจผลสดล่าสุด ") +
        new Date(checked).toLocaleString(en ? "en-GB" : "th-TH", {
          timeZone: defaultTimeZone,
          dateStyle: "medium",
          timeStyle: "short",
        }) +
        (en ? " (Bangkok)" : " น. (เวลาไทย)")
      : null;
  return [cadence, when].filter(Boolean).join(" · ");
}

export function feedWarning(feed: Feed, live = false, en = false) {
  if (feed === undefined) return null;
  if (!feed)
    return en
      ? "Update status is unknown. Some matches may be missing."
      : "ยังไม่ทราบสถานะการอัปเดตผลฟุตบอล ข้อมูลอาจไม่ครบ";
  if (feed.issueCode === "daily_quota") return dailyScoreLimitNotice(en);
  const updatedAt = live ? feed.liveUpdatedAt : feed.calendarUpdatedAt;
  if (!feed.issueCode) {
    if (!live && feed.missingCalendarDates?.length)
      return en
        ? "Some dates have not been checked yet. Matches may be missing."
        : "ยังตรวจโปรแกรมไม่ครบทุกวันในช่วงนี้ บางคู่อาจยังไม่แสดง";
    if (!updatedAt)
      return en
        ? "Waiting for data from the football provider."
        : "กำลังรอข้อมูลจากผู้ให้บริการผลฟุตบอล";
    if (Date.now() - Date.parse(updatedAt) < (live ? 10 * 60_000 : 24 * 3600_000)) return null;
    if (!live)
      return en
        ? "The schedule has not been updated in the last 24 hours."
        : "โปรแกรมการแข่งขันยังไม่ได้รับการอัปเดตในรอบ 24 ชั่วโมง";
    return en
      ? "Live scores may be delayed. Waiting for the next update."
      : "ผลสดอาจล่าช้า กำลังรอข้อมูลล่าสุดจากผู้ให้บริการ";
  }
  const warning =
    feed.issueCode === "plan"
      ? en
        ? "API-Football access is limited. Some matches may be missing."
        : "API-Football ยังไม่อนุญาตให้ดึงข้อมูล ข้อมูลอาจไม่ครบ"
      : feed.issueCode === "quota"
        ? en
          ? "The update quota has been reached. Scores may be delayed."
          : "โควตาอัปเดตผลฟุตบอลหมด ข้อมูลอาจล่าช้า"
        : en
          ? "Updates are temporarily unavailable. Scores may be delayed."
          : "ระบบอัปเดตผลฟุตบอลขัดข้องชั่วคราว ข้อมูลอาจล่าช้า";
  if (!updatedAt || (live && liveCheckInfo(feed, en))) return warning;
  return (
    warning +
    (en ? " · Last updated " : " · อัปเดตล่าสุด ") +
    new Date(updatedAt).toLocaleString(en ? "en-GB" : "th-TH", {
      timeZone: defaultTimeZone,
      dateStyle: "short",
      timeStyle: "short",
    })
  );
}
