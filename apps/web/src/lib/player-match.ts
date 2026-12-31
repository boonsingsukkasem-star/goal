import { playerAppearance } from "@goal-app/config";
import type { FootballPlayerProfile } from "@goal-app/api-client";

export function playerMatchStats(
  fixture: FootballPlayerProfile["recentFixtures"][number],
  en = false,
) {
  const { role, stats } = playerAppearance(fixture, en);
  return [role, stats].filter(Boolean).join(" · ");
}
