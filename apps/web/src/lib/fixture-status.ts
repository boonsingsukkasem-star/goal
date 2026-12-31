import type { FootballFixturePage, FootballFixturePageDataItem } from "@goal-app/api-client";
import { dailyScoreLimitNotice, matchStateName, shootoutLabel } from "@goal-app/config";
type Fixture = Pick<
  FootballFixturePageDataItem,
  "state" | "startsAt" | "isLive" | "scoreObservedAt"
>;
export function isFixtureFinished(fixture: Fixture) {
  return ["FT", "AET", "PEN", "AWD", "WO"].includes(fixture.state.code ?? "");
}
export function isFixtureUpcoming(fixture: Fixture) {
  return ["NS", "TBD"].includes(fixture.state.code ?? "");
}
const labels: Record<string, string> = {
  "1H": "ครึ่งแรก",
  HT: "HT",
  "2H": "ครึ่งหลัง",
  FT: "FT",
  ET: "ต่อเวลา",
  AET: "AET",
  PEN: "FT · จุดโทษ",
  P: "ดวลจุดโทษ",
  PST: "เลื่อนแข่ง",
  SUSP: "พักการแข่งขัน",
  CANC: "ยกเลิก",
  TBD: "รอยืนยันเวลา",
  WO: "ชนะบาย",
  ABD: "ยุติการแข่งขัน",
  AWD: "ตัดสินผล",
  INT: "หยุดชั่วคราว",
  BT: "พักช่วงต่อเวลา",
  LIVE: "LIVE",
};
export function fixtureStatus(
  fixture: Fixture & Partial<Pick<FootballFixturePageDataItem, "shootout" | "participants">>,
  includeShootout = true,
  en = false,
) {
  if (fixture.scoreObservedAt)
    return (
      (en ? "Saved " : "บันทึก ") +
      new Intl.DateTimeFormat(en ? "en-GB" : "th-TH", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: "Asia/Bangkok",
      }).format(new Date(fixture.scoreObservedAt))
    );
  if (includeShootout && fixture.state.code === "PEN")
    return shootoutLabel(fixture, en) ?? (en ? matchStateName("PEN", true) : labels.PEN!);
  if (en && fixture.state.code !== "NS") return matchStateName(fixture.state.code, true);
  if (fixture.state.code !== "NS")
    return labels[fixture.state.code ?? ""] ?? fixture.state.name ?? "รออัปเดต";
  return new Intl.DateTimeFormat("th-TH", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(new Date(fixture.startsAt));
}

export function feedIssueMessage(code?: string | null) {
  switch (code) {
    case "plan":
      return "API-Football ปฏิเสธการเข้าถึง กรุณาตรวจสอบสิทธิ์ API และแพ็กเกจ";
    case "daily_quota":
      return dailyScoreLimitNotice();
    case "quota":
      return "โควตา API-Football ไม่เพียงพอสำหรับการอัปเดต";
    case "provider":
      return "ผู้ให้บริการผลฟุตบอลไม่พร้อมใช้งานชั่วคราว";
    default:
      return code ? "ระบบอัปเดตผลฟุตบอลขัดข้องชั่วคราว" : null;
  }
}

type Feed = FootballFixturePage["feed"];

export function isLiveScanStale(feed: Feed, now = Date.now()) {
  if (!feed) return false;
  const checked = Date.parse(feed.liveUpdatedAt ?? "");
  // The API excludes observations older than ten minutes, even on the hourly plan.
  return !Number.isFinite(checked) || now - checked > 10 * 60_000;
}

export function calendarWarning(feed: Feed, now = Date.now()) {
  const issue = feedIssueMessage(feed?.issueCode);
  if (!feed || issue) return issue;
  if (feed.missingCalendarDates?.length)
    return "ยังตรวจโปรแกรมไม่ครบทุกวันในช่วงนี้ บางคู่อาจยังไม่แสดง";
  const checked = Date.parse(feed.calendarUpdatedAt ?? "");
  if (!Number.isFinite(checked) || now - checked > 24 * 60 * 60_000)
    return "โปรแกรมการแข่งขันยังไม่ได้รับการอัปเดตในรอบ 24 ชั่วโมง";
  return null;
}

export function liveScanLabel(feed: Feed) {
  if (!feed) return null;
  const checked = Date.parse(feed.liveUpdatedAt ?? "");
  const interval = feed.plan === "free" ? "1 ชั่วโมง" : `${feed.refreshSeconds} วินาที`;
  const stamp = Number.isFinite(checked)
    ? new Intl.DateTimeFormat("th-TH", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "Asia/Bangkok",
      }).format(checked)
    : null;
  if (feed.issueCode === "daily_quota") return stamp ? `ตรวจล่าสุด ${stamp} น. (เวลาไทย)` : null;
  return `ตรวจผลประมาณทุก ${interval}${stamp ? ` · ตรวจล่าสุด ${stamp} น.` : ""}`;
}
