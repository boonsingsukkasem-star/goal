import { shiftHomeDate } from "@goal-app/config";
export {
  groupHomeFixtures,
  homeFixtureQuery,
  liveHomeQuery,
  shiftHomeDate,
  type HomeFixtureFilter,
} from "@goal-app/config";

export function homeDateLabel(date: string, today: string) {
  if (date === today) return "วันนี้";
  if (date === shiftHomeDate(today, 1)) return "พรุ่งนี้";
  if (date === shiftHomeDate(today, -1)) return "เมื่อวาน";
  return new Intl.DateTimeFormat("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(new Date(`${date}T12:00:00+07:00`));
}
