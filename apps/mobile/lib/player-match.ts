import type { FootballPlayerProfile } from "@goal-app/api-client";
type PlayerMatch = FootballPlayerProfile["recentFixtures"][number];

export function playerDetails(match: PlayerMatch, en: boolean, includeTeam = true) {
  const roles = en
    ? { starter: "Starter", substitute: "Substitute", unused: "Unused substitute", unknown: null }
    : { starter: "ตัวจริง", substitute: "ลงสำรอง", unused: "สำรองไม่ได้ลงสนาม", unknown: null };
  return {
    id: match.fixtureId,
    name: match.fixtureName,
    startsAt: match.startsAt,
    detail: [
      includeTeam && match.teamName,
      match.jerseyNumber == null ? null : "#" + match.jerseyNumber,
      match.participation && roles[match.participation],
    ]
      .filter(Boolean)
      .join(" · "),
    stats: [
      match.minutes == null ? null : match.minutes + (en ? " min" : " นาที"),
      match.goals == null
        ? null
        : match.goals + (en ? (match.goals === 1 ? " goal" : " goals") : " ประตู"),
      match.assists == null
        ? null
        : match.assists + (en ? (match.assists === 1 ? " assist" : " assists") : " แอสซิสต์"),
      match.rating == null ? null : (en ? "Rating " : "เรตติ้ง ") + match.rating,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
