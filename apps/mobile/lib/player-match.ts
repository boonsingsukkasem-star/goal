import { playerAppearance } from "@goal-app/config";
import type { FootballPlayerProfile } from "@goal-app/api-client";
type PlayerMatch = FootballPlayerProfile["recentFixtures"][number];

export function playerDetails(match: PlayerMatch, en: boolean, includeTeam = true) {
  const { role, stats } = playerAppearance(match, en);
  return {
    id: match.fixtureId,
    name: match.fixtureName,
    startsAt: match.startsAt,
    detail: [
      includeTeam && match.teamName,
      match.jerseyNumber == null ? null : "#" + match.jerseyNumber,
      role,
    ]
      .filter(Boolean)
      .join(" · "),
    stats,
  };
}
