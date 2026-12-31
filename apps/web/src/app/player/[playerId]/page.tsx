import { catalogFilters, type CatalogSearchParams } from "@/app/explore/catalog-route";
import { ApiRequestError } from "@goal-app/api-client";
import Link from "next/link";
import { footballHref } from "@/lib/football-links";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { comparisonHref } from "@/app/compare/comparison-link";
import { FavoriteButton } from "@/components/community/favorite-button";
import { FixturesIncomplete } from "@/components/football/profile-navigation";
import {
  FootballProfileHeader,
  FootballProfilePage,
  FootballProfilePanel,
} from "@/components/football/profile-shell";
import { StatePanel } from "@/components/shared/state-panel";
import { goalApi } from "@/lib/api";
import { playerMatchStats } from "@/lib/player-match";

export default async function PlayerPage({
  params,
  searchParams,
}: {
  params: Promise<{ playerId: string }>;
  searchParams?: Promise<CatalogSearchParams>;
}) {
  await connection();
  const query = await searchParams;
  const en = query?.language === "en";
  const filters = catalogFilters(query?.q, query?.types);
  const { playerId } = await params;
  const id = Number(playerId);
  if (!/^[1-9]\d*$/.test(playerId) || !Number.isSafeInteger(id)) notFound();
  const profile = await goalApi()
    .getFootballPlayer(id)
    .catch((error: unknown) => {
      if (error instanceof ApiRequestError && error.status === 404) notFound();
      throw error;
    });
  return (
    <FootballProfilePage>
      <FootballProfileHeader
        action={
          <div className="flex flex-wrap items-center gap-3">
            <FavoriteButton
              filters={filters}
              en={en}
              entityId={profile.player.id}
              entityType="player"
            />
            <Link
              href={comparisonHref({
                language: en ? "en" : "th",
                entityType: "player",
                leftId: profile.player.id,
              })}
              prefetch={false}
              className="inline-flex min-h-11 items-center border border-border px-4 text-sm font-semibold text-primary hover:border-primary"
            >
              {en ? "Compare player" : "เปรียบเทียบนักเตะ"}
            </Link>
          </div>
        }
        description={
          profile.player.dateOfBirth
            ? `${en ? "Born" : "เกิด"} ${new Date(profile.player.dateOfBirth).toLocaleDateString(en ? "en-GB" : "th-TH", { dateStyle: "long", timeZone: "Asia/Bangkok" })}`
            : "Football player"
        }
        eyebrow="Player profile"
        imageUrl={profile.player.imageUrl}
        title={profile.player.displayName}
      />
      <FootballProfilePanel className="mt-5" title={en ? "Recent matches" : "การแข่งขันล่าสุด"}>
        {profile.fixturesIncomplete && <FixturesIncomplete en={en} />}
        <div className="space-y-3">
          {!profile.fixturesIncomplete && profile.recentFixtures.length === 0 ? (
            <StatePanel
              className="min-h-40 border-0 bg-transparent"
              description={
                en
                  ? "Appearances will be listed when the provider supplies them."
                  : "การแข่งขันที่นักเตะมีส่วนร่วมจะแสดงเมื่อผู้ให้บริการมีข้อมูล"
              }
              title={en ? "No recent matches available" : "ยังไม่มีข้อมูลการแข่งขันล่าสุด"}
            />
          ) : (
            profile.recentFixtures.map((fixture) => {
              const stats = playerMatchStats(fixture, en);
              return (
                <article
                  className="border border-border bg-background p-4 [overflow-wrap:anywhere] hover:border-primary/60"
                  key={fixture.fixtureId}
                >
                  <Link
                    className="block py-1 font-semibold hover:text-primary"
                    prefetch={false}
                    href={footballHref("match", fixture.fixtureId, en)}
                  >
                    {fixture.fixtureName}
                  </Link>
                  <p className="mt-1 font-label text-xs text-muted-foreground">
                    <time dateTime={fixture.startsAt}>
                      {new Date(fixture.startsAt).toLocaleString(en ? "en-GB" : "th-TH", {
                        dateStyle: "medium",
                        timeZone: "Asia/Bangkok",
                        timeStyle: "short",
                      })}
                    </time>
                    {fixture.jerseyNumber != null
                      ? ` · ${en ? "#" : "หมายเลข "}${fixture.jerseyNumber}`
                      : ""}
                  </p>
                  <Link
                    className="mt-2 inline-block py-1 text-sm text-primary hover:underline"
                    prefetch={false}
                    href={footballHref("team", fixture.teamId, en)}
                  >
                    {fixture.teamName || (en ? "View team" : "ดูข้อมูลทีม")}
                  </Link>
                  {stats.length > 0 && (
                    <p className="mt-1 text-sm leading-6 tabular-nums">{stats}</p>
                  )}
                </article>
              );
            })
          )}
        </div>
      </FootballProfilePanel>
    </FootballProfilePage>
  );
}
