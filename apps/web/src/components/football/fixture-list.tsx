import type { FootballFixturePageDataItem as Fixture } from "@goal-app/api-client";
import { FixtureScoreRow } from "@/components/football/fixture-score-row";
import { StatePanel } from "@/components/shared/state-panel";

export function FixtureList({ fixtures, en = false }: { fixtures: Fixture[]; en?: boolean }) {
  if (fixtures.length === 0)
    return (
      <StatePanel
        className="min-h-40 border-0 bg-transparent"
        description={
          en
            ? "Upcoming fixtures and recent results will appear here when available."
            : "ระบบจะแสดงการแข่งขันที่กำลังจะมาถึงและผลล่าสุดเมื่อมีข้อมูล"
        }
        title={en ? "No matches in this period" : "ยังไม่มีโปรแกรมการแข่งขันในช่วงนี้"}
      />
    );
  return (
    <div className="space-y-3">
      {fixtures.map((fixture) => (
        <FixtureScoreRow en={en} fixture={fixture} key={fixture.id} variant="compact" />
      ))}
    </div>
  );
}
