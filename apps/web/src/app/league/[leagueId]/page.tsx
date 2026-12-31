import { ApiRequestError } from "@goal-app/api-client";
import { defaultTimeZone, formResultLabel, getLeagueForm } from "@goal-app/config";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { FavoriteButton } from "@/components/community/favorite-button";
import { FixtureList } from "@/components/football/fixture-list";
import { FixturesIncomplete } from "@/components/football/profile-navigation";
import {
  FootballProfileHeader,
  FootballProfilePage,
  FootballProfilePanel,
} from "@/components/football/profile-shell";
import { StatePanel } from "@/components/shared/state-panel";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { goalApi } from "@/lib/api";

function routeId(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function MissingSeason({ leagueId }: { leagueId: number }) {
  return (
    <FootballProfilePage>
      <FootballProfilePanel title="ไม่พบฤดูกาลนี้ในลีกที่เลือก">
        <Link className="text-primary underline" href={`/league/${leagueId}`}>
          ดูฤดูกาลหลักของลีก
        </Link>
      </FootballProfilePanel>
    </FootballProfilePage>
  );
}

export default async function LeaguePage({
  params,
  searchParams,
}: {
  params: Promise<{ leagueId: string }>;
  searchParams?: Promise<{ seasonId?: string | string[] }>;
}) {
  await connection();
  const id = routeId((await params).leagueId);
  if (id === null) notFound();
  const requested = (await searchParams)?.seasonId;
  const seasonId = requested === undefined ? undefined : routeId(requested);
  if (seasonId === null) return <MissingSeason leagueId={id} />;
  const request =
    seasonId === undefined
      ? goalApi().getFootballLeague(id)
      : goalApi().getFootballLeague(id, { seasonId });
  const profile = await request.catch((error: unknown) => {
    if (error instanceof ApiRequestError && error.status === 404) {
      if (seasonId !== undefined) return null;
      notFound();
    }
    throw error;
  });
  if (!profile || (seasonId !== undefined && profile.season?.id !== seasonId))
    return <MissingSeason leagueId={id} />;
  const checkedAt = profile.standingsStatus?.checkedAt;
  const quota = profile.standingsStatus?.refreshIssue === "quota";
  const form = profile.standings.length
    ? []
    : getLeagueForm(profile.formFixtures ?? profile.fixtures);
  const noTable = quota
    ? "โควตาอัปเดตตารางคะแนนไม่เพียงพอในขณะนี้"
    : profile.standingsStatus?.state === "plan_limited"
      ? "แพ็กเกจ API-Football ปัจจุบันไม่เปิดให้เข้าถึงตารางคะแนนฤดูกาลนี้"
      : profile.standingsStatus?.state === "unsupported"
        ? "ผู้ให้บริการไม่รองรับตารางคะแนนสำหรับรายการและฤดูกาลนี้"
        : profile.standingsStatus?.state === "error"
          ? "ดึงตารางคะแนนไม่สำเร็จ ระบบจะลองใหม่ภายหลัง"
          : "ยังไม่มีตารางคะแนนที่บันทึกไว้สำหรับฤดูกาลนี้";
  return (
    <FootballProfilePage className="max-w-6xl">
      <FootballProfileHeader
        action={
          <FavoriteButton entityId={profile.league.id} entityType="league" seasonId={seasonId} />
        }
        description={[
          profile.league.country,
          profile.league.shortCode,
          profile.season?.name,
          profile.league.type,
        ]
          .filter(Boolean)
          .join(" · ")}
        eyebrow="League profile"
        imageUrl={profile.league.imageUrl}
        title={profile.league.name}
      />
      {profile.seasons && profile.seasons.length > 1 && (
        <nav aria-label="เลือกฤดูกาล" className="mt-5 flex flex-wrap items-center gap-2">
          <span className="mr-2 text-sm text-muted-foreground">ฤดูกาล</span>
          {profile.seasons.map((season) => {
            const selected = season.id === profile.season?.id;
            return (
              <Link
                key={season.id}
                aria-current={selected ? "page" : undefined}
                className={`rounded-full border px-4 py-2 text-sm font-semibold ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary"}`}
                href={`/league/${id}?seasonId=${season.id}`}
                prefetch={false}
              >
                {season.name}
                {season.isCurrent ? " · ปัจจุบัน" : ""}
              </Link>
            );
          })}
        </nav>
      )}
      <div className="mt-5 grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <FootballProfilePanel title="ตารางคะแนน">
          {checkedAt && (
            <p className="mb-3 text-xs text-muted-foreground">
              ตรวจสอบล่าสุด{" "}
              <time dateTime={checkedAt}>
                {new Date(checkedAt).toLocaleString("th-TH", {
                  timeZone: defaultTimeZone,
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>{" "}
              น. ตามเวลาไทย
            </p>
          )}
          {form.length ? (
            <section>
              <p role="status" className="mb-5 text-sm text-muted-foreground">
                {noTable}
              </p>
              <h2 className="font-headline-thai text-xl font-semibold">ฟอร์มจากผลที่บันทึกไว้</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                สูงสุด 5 นัดต่อทีมในฤดูกาลนี้ · นัดล่าสุดอยู่ซ้าย · เลือกผลเพื่อดูเกม
              </p>
              <p className="mt-2 text-xs text-muted-foreground">W ชนะ · D เสมอ · L แพ้</p>
              <ul className="mt-4 divide-y divide-border">
                {form.map(({ team, results }) => (
                  <li
                    key={team.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <Link
                      prefetch={false}
                      className="min-w-0 break-words font-semibold hover:text-primary"
                      href={`/team/${team.id}`}
                    >
                      {team.name}
                    </Link>
                    <div className="flex flex-wrap gap-1">
                      {results.map((game) => (
                        <Link
                          prefetch={false}
                          key={game.fixtureId}
                          className="grid size-9 place-items-center border border-border bg-background font-label text-sm hover:border-primary"
                          href={`/match/${game.fixtureId}`}
                          aria-label={formResultLabel(team.name, game)}
                          title={formResultLabel(team.name, game)}
                        >
                          <span
                            className={
                              game.result === "W"
                                ? "text-primary"
                                : game.result === "L"
                                  ? "text-destructive"
                                  : "text-foreground"
                            }
                          >
                            {game.result}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : profile.standings.length === 0 ? (
            <StatePanel
              className="min-h-40 border-0 bg-transparent"
              description={noTable}
              title="ยังไม่มีข้อมูลตารางคะแนน"
            />
          ) : (
            <div className="overflow-x-auto">
              {profile.standingsStatus &&
                (quota ||
                  ["error", "plan_limited", "unsupported"].includes(
                    profile.standingsStatus.state,
                  )) && (
                  <p className="mb-3 text-sm text-muted-foreground" role="status">
                    {quota
                      ? "โควตาอัปเดตตารางคะแนนไม่เพียงพอ"
                      : profile.standingsStatus.state === "plan_limited"
                        ? "API-Football ไม่อนุญาตให้อัปเดตตารางคะแนน"
                        : "อัปเดตตารางคะแนนไม่สำเร็จ"}{" "}
                    · กำลังแสดงตารางคะแนนที่บันทึกไว้
                  </p>
                )}
              <Table className="min-w-[30rem]">
                <TableHeader className="font-label text-xs text-muted-foreground uppercase">
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>ทีม</TableHead>
                    <TableHead className="text-right">แข่ง</TableHead>
                    <TableHead className="text-right">GD</TableHead>
                    <TableHead className="text-right">แต้ม</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {profile.standings.map((row) => (
                    <TableRow key={`${row.groupName ?? ""}:${row.team.id}`}>
                      <TableCell className="font-label text-primary">{row.position}</TableCell>
                      <TableCell>
                        <Link
                          className="font-semibold hover:text-primary"
                          href={`/team/${row.team.id}`}
                        >
                          {row.team.name}
                          {row.groupName && (
                            <span className="ml-2 text-xs text-muted-foreground">
                              {row.groupName}
                            </span>
                          )}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right">
                        {row.details.PLAYED ?? row.details.OVERALL_MATCHES_PLAYED ?? "–"}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.details.GOAL_DIFFERENCE ?? row.details.OVERALL_GOAL_DIFFERENCE ?? "–"}
                      </TableCell>
                      <TableCell className="text-right font-bold">{row.points}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </FootballProfilePanel>
        <FootballProfilePanel title="โปรแกรมล่าสุด">
          {profile.fixturesIncomplete && <FixturesIncomplete />}
          {(!profile.fixturesIncomplete || profile.fixtures.length > 0) && (
            <FixtureList fixtures={profile.fixtures} />
          )}
        </FootballProfilePanel>
      </div>
    </FootballProfilePage>
  );
}
