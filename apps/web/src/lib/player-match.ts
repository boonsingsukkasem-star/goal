import type { FootballPlayerProfile } from "@goal-app/api-client";

export function playerMatchStats(fixture: FootballPlayerProfile["recentFixtures"][number]) {
  const participation = {
    starter: "ตัวจริง",
    substitute: "ลงสำรอง",
    unused: "สำรองไม่ได้ลงสนาม",
    unknown: null,
  }[fixture.participation ?? "unknown"];
  return [
    participation,
    fixture.minutes != null ? `${fixture.minutes} นาที` : null,
    fixture.goals != null ? `${fixture.goals} ประตู` : null,
    fixture.assists != null ? `${fixture.assists} แอสซิสต์` : null,
    fixture.rating != null ? `เรตติ้ง ${fixture.rating}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
