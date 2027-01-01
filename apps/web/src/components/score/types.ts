export type MatchCardInsight = {
  generatedAt: string;
  fixtureId: number;
  keyFactor: string | null;
  momentum: {
    explanation: string;
    minute: number;
    intensity: number;
    teamId: number | null;
  } | null;
};
