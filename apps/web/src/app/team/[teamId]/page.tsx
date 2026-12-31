import { catalogFilters, type CatalogSearchParams } from "@/app/explore/catalog-route";
import { ApiRequestError } from "@goal-app/api-client";
import { getTeamForm } from "@goal-app/config";
import Link from "next/link";
import { footballHref } from "@/lib/football-links";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { comparisonHref } from "@/app/compare/comparison-link";
import { FavoriteButton } from "@/components/community/favorite-button";
import { FixtureList } from "@/components/football/fixture-list";
import { FixtureScoreRow } from "@/components/football/fixture-score-row";
import { FixturesIncomplete } from "@/components/football/profile-navigation";
import {
  FootballProfileHeader,
  FootballProfilePage,
  FootballProfilePanel,
} from "@/components/football/profile-shell";
import { goalApi } from "@/lib/api";

export default async function TeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamId: string }>;
  searchParams?: Promise<CatalogSearchParams>;
}) {
  await connection();
  const query = await searchParams;
  const en = query?.language === "en";
  const filters = catalogFilters(query?.q, query?.types);
  const { teamId } = await params;
  const id = Number(teamId);
  if (!/^[1-9]\d*$/.test(teamId) || !Number.isSafeInteger(id)) notFound();
  const profile = await goalApi()
    .getFootballTeam(id)
    .catch((error: unknown) => {
      if (error instanceof ApiRequestError && error.status === 404) notFound();
      throw error;
    });
  const form = getTeamForm(profile.fixtures, id);
  return (
    <FootballProfilePage>
      <FootballProfileHeader
        action={
          <div className="flex flex-wrap items-center gap-4">
            <FavoriteButton
              filters={filters}
              en={en}
              entityId={profile.team.id}
              entityType="team"
            />
            <Link
              href={comparisonHref({
                language: en ? "en" : "th",
                entityType: "team",
                leftId: profile.team.id,
              })}
              prefetch={false}
              className="inline-flex min-h-11 items-center border border-border px-4 text-sm font-semibold text-primary hover:border-primary"
            >
              {en ? "Compare team" : "เปรียบเทียบทีม"}
            </Link>
            {form.length > 0 && (
              <div>
                <p className="mb-1 text-xs text-muted-foreground">
                  {en ? "Recent form · Latest on the left" : "ฟอร์มล่าสุด · นัดล่าสุดทางซ้าย"}
                </p>
                <nav
                  aria-label={en ? "Recent form" : "ฟอร์มล่าสุด"}
                  className="flex flex-wrap gap-1"
                >
                  {form.map(({ fixtureId, result }) => (
                    <Link
                      key={fixtureId}
                      href={footballHref("match", fixtureId, en)}
                      prefetch={false}
                      aria-label={`${(en ? { W: "Win", D: "Draw", L: "Loss" } : { W: "ชนะ", D: "เสมอ", L: "แพ้" })[result]} · ${profile.fixtures.find(({ id }) => id === fixtureId)?.name}`}
                      className="grid size-9 place-items-center border border-border bg-background font-label text-sm font-semibold hover:border-primary hover:text-primary"
                    >
                      {result}
                    </Link>
                  ))}
                </nav>
              </div>
            )}
          </div>
        }
        description={
          [
            profile.team.country,
            profile.team.shortCode,
            profile.team.founded ? (en ? "Founded " : "ก่อตั้ง ") + profile.team.founded : null,
          ]
            .filter(Boolean)
            .join(" · ") || "Football club"
        }
        eyebrow="Team profile"
        imageUrl={profile.team.imageUrl}
        title={profile.team.name}
      />
      <FootballProfilePanel
        className="mt-5"
        title={en ? "Fixtures and results" : "โปรแกรมและผลการแข่งขัน"}
      >
        {profile.fixturesIncomplete && <FixturesIncomplete en={en} />}
        {!profile.fixturesIncomplete && profile.fixtures.length === 0 && (
          <FixtureList en={en} fixtures={profile.fixtures} />
        )}
        <div className="space-y-3">
          {profile.fixtures.map((fixture) => {
            const opponent = fixture.participants.find(({ team }) => team.id !== id)?.team;
            return (
              <article
                className="border border-border bg-background [overflow-wrap:anywhere]"
                key={fixture.id}
              >
                <FixtureScoreRow
                  en={en}
                  className="border-0 pb-1 hover:text-primary"
                  fixture={fixture}
                  variant="compact"
                />
                <div className="flex flex-wrap gap-x-4 px-4 pb-2 text-xs text-primary">
                  <Link
                    className="py-2 hover:underline"
                    prefetch={false}
                    href={footballHref("league", fixture.league.id, en, fixture.seasonId)}
                  >
                    {en ? "View league" : "ดูลีก"} · {fixture.league.name}
                  </Link>
                  {opponent && (
                    <Link
                      className="py-2 hover:underline"
                      prefetch={false}
                      href={footballHref("team", opponent.id, en)}
                    >
                      {en ? "Opponent" : "คู่แข่ง"} · {opponent.name}
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </FootballProfilePanel>
    </FootballProfilePage>
  );
}
