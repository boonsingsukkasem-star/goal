import type { AiMatchAnalysisResponse } from "@goal-app/api-client";
import type { MatchCardInsight } from "./types";

export function cardInsight(
  id: number,
  result: AiMatchAnalysisResponse,
  language: "th" | "en" = "th",
): MatchCardInsight | undefined {
  const { analysis } = result;
  if (
    !analysis ||
    result.fixtureId !== id ||
    analysis.fixtureId !== id ||
    analysis.language !== language
  )
    return;
  const point = analysis.momentum.reduce<(typeof analysis.momentum)[number] | undefined>(
    (last, p) => (!last || p.minute >= last.minute ? p : last),
    undefined,
  );
  return {
    fixtureId: id,
    generatedAt: analysis.generatedAt,
    keyFactor: analysis.explanation.decidingFactors[0] ?? analysis.summary.short ?? null,
    momentum: point
      ? {
          intensity: point.intensity,
          teamId: point.teamId,
          minute: point.minute,
          explanation: point.explanation,
        }
      : null,
  };
}
