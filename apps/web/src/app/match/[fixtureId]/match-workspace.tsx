"use client";

import {
  ApiRequestError,
  getAiMatchAnalysis,
  requestAiMatchAnalysis,
  type AiMatchAnalysisResponse,
  type FootballFixtureDetail,
} from "@goal-app/api-client";
import {
  canShowMatchScore,
  emptyMatchSection,
  matchDetailNotice,
  eventCheckLabel,
  hasConfirmedKickoff,
  matchEventText,
  matchMinute,
  matchStateName,
  matchTime,
  savedScoreLabel,
  shootoutLabel,
  leagueLabel,
} from "@goal-app/config";
import { matchPlayerRatings, type AiLanguage } from "@goal-app/contracts";
import {
  Activity,
  Brain as BrainCircuit,
  Calendar as CalendarClock,
  StatsUpSquare as ChartNoAxesCombined,
  WarningCircle as CircleAlert,
  Refresh as RefreshCw,
  Sparks as Sparkles,
  Group as UsersRound,
  Flash as Zap,
} from "iconoir-react";
import Link from "next/link";
import { footballHref } from "@/lib/football-links";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { aiMessages } from "@/components/ai/ai-messages";
import { pollAiResult } from "@/components/ai/poll-ai-result";
import { reservationTimeout, useAiReservation } from "@/components/ai/use-ai-reservation";
import { StatePanel } from "@/components/shared/state-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fixtureStatus } from "@/lib/fixture-status";
import { configureGoalBrowserApi } from "@/lib/api-browser";

import { comparisonHref } from "@/app/compare/comparison-link";
import { matchTab, matchViewHref, type MatchTab } from "../match-ai-link";
import { MatchViewContext } from "./match-view";
import { formatKickoff, isPreMatch } from "./match-presentation";

type Analysis = NonNullable<AiMatchAnalysisResponse["analysis"]>;

const tabs: ReadonlyArray<{ icon: typeof Activity; label: string; value: MatchTab }> = [
  { icon: CalendarClock, label: "Overview", value: "overview" },
  { icon: UsersRound, label: "Lineups", value: "lineups" },
  { icon: ChartNoAxesCombined, label: "Stats", value: "stats" },
  { icon: BrainCircuit, label: "AI Tactics", value: "ai" },
];

function configureClient() {
  return configureGoalBrowserApi({ optionalAuth: true });
}

function getTeams(fixture: FootballFixtureDetail) {
  return {
    away: fixture.participants.find((participant) => participant.location === "away")?.team,
    home: fixture.participants.find((participant) => participant.location === "home")?.team,
  };
}

function findFormation(fixture: FootballFixtureDetail, teamId?: number) {
  return fixture.formations.find((formation) => formation.teamId === teamId)?.formation ?? "–";
}

function findExpectedGoals(fixture: FootballFixtureDetail, teamId?: number) {
  if (!teamId) return null;
  const statistic = fixture.statistics.find((item) => {
    const identity = `${item.typeCode ?? ""} ${item.typeName ?? ""}`
      .replaceAll("_", " ")
      .toLowerCase();
    return item.teamId === teamId && /(^|\s)xg($|\s)|expected goals/.test(identity);
  });
  return statistic?.value ?? null;
}

function formatStatus(fixture: FootballFixtureDetail, en: boolean) {
  if (fixture.scoreObservedAt) return matchStateName(null, en);
  if (
    fixture.isLive &&
    !["HT", "BT", "P", "INT", "SUSP"].includes(fixture.state.code ?? "") &&
    fixture.elapsed != null
  ) {
    return `${fixture.elapsed}' LIVE`;
  }
  if (en) return matchStateName(fixture.state.code, true);
  return fixture.state.code === "NS" ? "ยังไม่เริ่มแข่งขัน" : fixtureStatus(fixture, false);
}

function EventPlayer({ id, name, en }: { en: boolean; id: number | null; name: string }) {
  return id ? (
    <Link
      prefetch={false}
      className="text-primary underline-offset-4 hover:underline"
      href={footballHref("player", id, en)}
    >
      {name}
    </Link>
  ) : (
    <>{name}</>
  );
}

export function MatchHero({
  fixture,
  en = false,
}: {
  fixture: FootballFixtureDetail;
  en?: boolean;
}) {
  const { away, home } = getTeams(fixture);
  const penalties = shootoutLabel(fixture, en);
  const homeXg = findExpectedGoals(fixture, home?.id);
  const awayXg = findExpectedGoals(fixture, away?.id);

  return (
    <Card className="goal-ai-mesh relative overflow-hidden shadow-[2px_2px_0_0_#000]">
      <div
        className={`absolute right-4 top-4 z-10 flex items-center gap-2 font-label text-[0.65rem] font-bold tracking-[0.12em] uppercase ${fixture.scoreObservedAt || !fixture.state.code ? "text-muted-foreground" : "text-primary"}`}
      >
        {fixture.isLive && !fixture.scoreObservedAt ? (
          <span className="goal-live-pulse size-2 rounded-full bg-primary" />
        ) : null}
        {formatStatus(fixture, en)}
      </div>
      <CardContent className="relative grid min-h-64 grid-cols-[1fr_auto_1fr] items-center gap-3 px-3 pb-6 pt-14 text-center sm:gap-8 sm:px-8">
        <TeamIdentity
          en={en}
          formation={findFormation(fixture, home?.id)}
          imageUrl={home?.imageUrl}
          name={home?.name ?? "Home"}
          teamId={home?.id}
        />
        <div className="flex flex-col items-center">
          <div className="whitespace-nowrap font-headline text-5xl leading-none tracking-[0.04em] text-foreground tabular-nums sm:text-7xl">
            {!canShowMatchScore(fixture.state.code)
              ? "VS"
              : `${fixture.homeScore ?? "–"} - ${fixture.awayScore ?? "–"}`}
          </div>
          {hasConfirmedKickoff(fixture.state.code) && (
            <p className="mt-3 text-xs text-muted-foreground">
              {en
                ? "Kickoff · " + matchTime(fixture.startsAt, true) + " (Bangkok)"
                : "เวลาแข่งขัน · " + formatKickoff(fixture.startsAt) + " · เวลาไทย"}
            </p>
          )}
          {fixture.scoreObservedAt && (
            <p className="mt-2 text-xs text-muted-foreground">
              {savedScoreLabel(fixture.scoreObservedAt, en)}
            </p>
          )}
          {fixture.sourceUpdatedAt && fixture.sourceUpdatedAt !== fixture.scoreObservedAt && (
            <p className="mt-2 text-[0.65rem] text-muted-foreground">
              {fixture.source === "archived"
                ? en
                  ? "Archived"
                  : "ข้อมูลเก็บจากผู้ให้บริการเดิม"
                : "API-Football"}{" "}
              ·{" "}
              {en
                ? "Last updated " + matchTime(fixture.sourceUpdatedAt, true) + " (Bangkok)"
                : "ข้อมูลล่าสุด " + formatKickoff(fixture.sourceUpdatedAt)}
            </p>
          )}
          {Object.values(fixture.dataStatus ?? {}).some((section) => section.state === "error") && (
            <p className="mt-2 text-xs text-destructive">
              {en
                ? "Some match details could not be loaded."
                : "ข้อมูลบางส่วนโหลดไม่สำเร็จ กรุณาลองใหม่"}
            </p>
          )}
          {fixture.detailIssue && (
            <p role="status" className="mt-2 max-w-56 text-center text-xs text-muted-foreground">
              {matchDetailNotice(fixture.detailIssue, en)}
            </p>
          )}
          {homeXg !== null || awayXg !== null ? (
            <p className="mt-3 font-label text-[0.65rem] tracking-[0.1em] text-primary uppercase">
              xG · {homeXg ?? "–"} - {awayXg ?? "–"} ·{" "}
              {fixture.source === "archived" ? (en ? "Archived" : "ข้อมูลเดิม") : "API-Football"}
            </p>
          ) : (fixture.isLive || ["FT", "AET", "PEN"].includes(fixture.state.code ?? "")) &&
            !fixture.detailIssue &&
            fixture.statistics.some(
              (row) => row.value != null && String(row.value).trim() !== "",
            ) ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {en
                ? "The provider has no xG for this match."
                : "ผู้ให้บริการยังไม่มีค่า xG สำหรับแมตช์นี้"}
            </p>
          ) : null}
          <Link
            className="mt-4 max-w-32 font-label text-xs tracking-[0.1em] text-muted-foreground uppercase hover:text-primary sm:max-w-none"
            href={footballHref("league", fixture.league.id, en, fixture.seasonId)}
          >
            {leagueLabel(fixture.league)}
          </Link>
        </div>
        <TeamIdentity
          en={en}
          formation={findFormation(fixture, away?.id)}
          imageUrl={away?.imageUrl}
          name={away?.name ?? "Away"}
          teamId={away?.id}
        />
        {penalties && (
          <p className="col-span-full text-center text-sm font-bold text-primary">{penalties}</p>
        )}
        {home && away && home.id !== away.id && (
          <Link
            href={comparisonHref({
              entityType: "team",
              leftId: home.id,
              rightId: away.id,
              language: en ? "en" : "th",
            })}
            prefetch={false}
            className="col-span-full inline-flex min-h-11 items-center justify-self-center gap-2 border border-border px-4 text-sm font-semibold text-primary hover:border-primary"
          >
            <ChartNoAxesCombined aria-hidden="true" className="size-4" />
            {en ? "Compare teams" : "เปรียบเทียบสองทีม"}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

function TeamIdentity({
  en,
  formation,
  imageUrl,
  name,
  teamId,
}: {
  en: boolean;
  formation: string;
  imageUrl?: string | null;
  name: string;
  teamId?: number;
}) {
  const content = (
    <>
      <div
        aria-label={name}
        className="mx-auto grid size-16 place-items-center bg-contain bg-center bg-no-repeat font-headline text-2xl text-primary drop-shadow-lg sm:size-24"
        role="img"
        style={imageUrl ? { backgroundImage: `url(${JSON.stringify(imageUrl)})` } : undefined}
      >
        {!imageUrl ? name.slice(0, 2).toUpperCase() : null}
      </div>
      <h1 className="mt-3 line-clamp-2 font-headline text-xl leading-tight tracking-[0.03em] uppercase sm:text-3xl">
        {name}
      </h1>
      <Badge className="mt-3" variant="outline">
        {formation}
      </Badge>
    </>
  );

  return teamId ? (
    <Link
      className="min-w-0 transition-colors hover:text-primary"
      href={footballHref("team", teamId, en)}
    >
      {content}
    </Link>
  ) : (
    <div className="min-w-0">{content}</div>
  );
}

export function freshestAnalysis(
  server: AiMatchAnalysisResponse,
  local: AiMatchAnalysisResponse | null,
) {
  if (!local || local.fixtureId !== server.fixtureId || !local.updatedAt) return server;
  return !server.updatedAt || Date.parse(local.updatedAt) >= Date.parse(server.updatedAt)
    ? local
    : server;
}

export function MatchWorkspace({
  children,
  newsLanguage,
  fixture,
  initialAi,
  initialTab = "overview",
  language = "th",
  analysisId,
  pinned = false,
}: {
  fixture: FootballFixtureDetail;
  initialAi: AiMatchAnalysisResponse | null;
  initialTab?: MatchTab;
  language?: AiLanguage;
  analysisId?: string;
  pinned?: boolean;
  children?: ReactNode;
  newsLanguage?: AiLanguage;
}) {
  const en = language === "en";
  const messages = aiMessages[language];
  const [activeTab, setActiveTab] = useState<MatchTab>(initialTab);
  const [localAi, setLocalAi] = useState<AiMatchAnalysisResponse | null>(null);
  const [followLatest, setFollowLatest] = useState(false);
  const pinnedId = followLatest ? undefined : analysisId;
  const latestHref = matchViewHref(fixture.id, { tab: "ai", language }, newsLanguage);
  const view = { tab: activeTab, language, analysisId: activeTab === "ai" ? pinnedId : undefined };
  function changeTab(value: string) {
    const tab = matchTab(value);
    setActiveTab(tab);
    window.history.replaceState(
      null,
      "",
      matchViewHref(fixture.id, { tab, language, analysisId: pinnedId }, newsLanguage),
    );
  }
  // After a new reservation the server props may still refer to the notification.
  const ai =
    followLatest && localAi ? localAi : initialAi ? freshestAnalysis(initialAi, localAi) : localAi;
  const updatedAt = ai?.updatedAt ?? null;
  const [missingAt, setMissingAt] = useState<string | null | undefined>();
  const missingPinned =
    pinned &&
    !followLatest &&
    (missingAt === updatedAt ||
      (ai !== null &&
        (ai.status === null ||
          (!ai.analysis && (ai.status === "completed" || ai.status === "failed")))));
  const [signedIn, setSignedIn] = useState(false);
  const [quota, setQuota] = useState<{ remaining: number; revision: string | null } | null>(null);
  const owner = useRef<string | null>(null);
  const { requesting, reserve, cancel } = useAiReservation();
  const [error, setError] = useState<string | null>(null);
  const [requestedAt, setRequestedAt] = useState<string | null | undefined>();
  const [timedOutAt, setTimedOutAt] = useState<string | null | undefined>();
  const timedOut = timedOutAt !== undefined && timedOutAt === updatedAt;
  // A newer terminal server result supersedes even a hung client-side GET.
  const polling =
    requestedAt === updatedAt ||
    (!missingPinned && !timedOut && (ai?.status === "queued" || ai?.status === "running"));
  const serviceUnavailable = ai?.status === "failed" && ai.failureReason === "service_unavailable";

  useEffect(() => {
    const supabase = configureClient();
    const listener = supabase?.auth.onAuthStateChange((_event, session) => {
      const userId = session?.user.id ?? null;
      if (owner.current !== userId) {
        setQuota(null);
        cancel();
        setError(null);
        owner.current = userId;
      }
      setSignedIn(Boolean(session));
    });
    return () => {
      owner.current = null;
      listener?.data.subscription.unsubscribe();
    };
  }, [cancel]);

  useEffect(() => {
    if (!polling) return;
    return pollAiResult(
      (signal) =>
        getAiMatchAnalysis(
          fixture.id,
          { language, ...(pinnedId ? { analysisId: pinnedId } : {}) },
          { signal },
        ),
      (result) => {
        if (pinnedId && result.status === null) setMissingAt(updatedAt);
        setQuota((current) =>
          current && current.revision === updatedAt && result.status === "completed"
            ? { ...current, revision: result.updatedAt }
            : null,
        );
        setLocalAi(result);
        setRequestedAt(undefined);
        setTimedOutAt(undefined);
        setError(null);
      },
      () => {
        setQuota(null);
        setRequestedAt(undefined);
        setTimedOutAt(updatedAt);
      },
      (cause) => {
        if (!(cause instanceof ApiRequestError) || ![401, 403, 404].includes(cause.status))
          return false;
        setQuota(null);
        setRequestedAt(undefined);
        if (cause.status === 404 && pinnedId) {
          setMissingAt(updatedAt);
          setError(null);
          return true;
        }
        setTimedOutAt(updatedAt);
        if (cause.status === 401 || cause.status === 403) setSignedIn(false);
        setError(cause.status === 404 ? messages.missingMatch : messages.signInMatch);
        return true;
      },
    );
  }, [polling, fixture.id, updatedAt, language, pinnedId, messages]);

  function switchToLatest() {
    if (!pinned || followLatest) return;
    setFollowLatest(true);
    // A reservation can finish after the user has already switched tabs.
    const current = new URLSearchParams(window.location.search);
    if (current.get("tab") === "ai") window.history.replaceState(null, "", latestHref);
  }

  const requestAnalysis = async () => {
    if (requesting || polling) return;
    setError(null);
    setQuota(null);
    if (!missingPinned && (timedOut || !ai)) {
      setTimedOutAt(undefined);
      setRequestedAt(updatedAt);
      return;
    }
    if (!owner.current) return;
    await reserve(
      (signal) => {
        configureClient();
        return requestAiMatchAnalysis(fixture.id, { language }, { signal });
      },
      (reservation) => {
        switchToLatest();
        setQuota({ remaining: reservation.quotaRemaining, revision: updatedAt });
        setTimedOutAt(undefined);
        setRequestedAt(updatedAt);
      },
      (requestError) => {
        // A connection or response parsing failure can happen after the job was reserved.
        if (requestError === reservationTimeout || !(requestError instanceof ApiRequestError)) {
          switchToLatest();
          setTimedOutAt(updatedAt);
          setError(messages.unknown);
          return;
        }
        if (requestError.status === 401) setSignedIn(false);
        setError(
          requestError.status === 429
            ? messages.quota
            : requestError.status === 401
              ? messages.signInMatch
              : requestError.status === 404
                ? messages.missingMatch
                : requestError.status === 503
                  ? messages.unavailable
                  : en
                    ? "Could not request analysis. Try again."
                    : "ส่งคำขอวิเคราะห์ไม่ได้ กรุณาลองอีกครั้ง",
        );
      },
    );
  };

  return (
    <>
      <Tabs className="mt-4 gap-0" onValueChange={changeTab} value={activeTab}>
        <TabsList className="flex h-auto w-full overflow-x-auto border-x-0 border-t-0 bg-transparent p-0">
          {tabs.map((tab) => (
            <TabsTrigger
              className="min-h-14 flex-1 shrink-0 border-x-0 border-t-0 border-b-2 border-transparent bg-transparent px-3 text-[0.65rem] text-muted-foreground data-[state=active]:border-primary data-[state=active]:bg-surface/50 data-[state=active]:text-primary sm:px-5 sm:text-xs"
              key={tab.value}
              value={tab.value}
            >
              <tab.icon className="hidden size-4 sm:block" /> {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview">
          <OverviewPanel fixture={fixture} en={en} />
        </TabsContent>
        <TabsContent value="lineups">
          <LineupsPanel fixture={fixture} en={en} />
        </TabsContent>
        <TabsContent value="stats">
          <StatsPanel fixture={fixture} en={en} />
        </TabsContent>
        <TabsContent value="ai">
          {missingPinned ? (
            <Alert className="mt-4">
              <CircleAlert />
              <AlertDescription>
                {ai?.status === "failed"
                  ? en
                    ? "The linked analysis is unavailable."
                    : "บทวิเคราะห์จากการแจ้งเตือนไม่พร้อมใช้งาน"
                  : en
                    ? "The linked analysis was not found."
                    : "ไม่พบบทวิเคราะห์จากการแจ้งเตือน"}
                <Link className="ml-2 text-primary underline" href={latestHref} prefetch={false}>
                  {en ? "View latest analysis" : "ดูผลวิเคราะห์ล่าสุด"}
                </Link>
              </AlertDescription>
            </Alert>
          ) : activeTab === "ai" &&
            ai?.status === null &&
            !ai.analysis &&
            !error &&
            !timedOut &&
            !polling &&
            !requesting ? (
            <p className="mt-4 text-sm text-muted-foreground" role="status">
              {en ? "No analysis in this language yet." : "ยังไม่มีบทวิเคราะห์ในภาษานี้"}
            </p>
          ) : null}
          <AiTacticsPanel
            en={en}
            loginNext={matchViewHref(
              fixture.id,
              { tab: "ai", language, analysisId: pinnedId },
              newsLanguage,
            )}
            analysis={ai?.analysis ?? null}
            error={
              error ??
              (timedOut && !requesting
                ? messages.delayed
                : !ai && !polling && !missingPinned
                  ? messages.readFailed
                  : ai?.status === "failed" && !requesting && !polling
                    ? serviceUnavailable
                      ? messages.unavailable
                      : en
                        ? "Match analysis failed. Try again."
                        : "วิเคราะห์แมตช์ไม่สำเร็จ กรุณาลองอีกครั้ง"
                    : null)
            }
            fixture={fixture}
            isWorking={requesting || polling}
            onRequest={() => void requestAnalysis()}
            quota={
              quota?.revision === updatedAt && (polling || ai?.status === "completed")
                ? quota.remaining
                : null
            }
            recheck={!missingPinned && (timedOut || !ai) && (signedIn || !error)}
            signedIn={signedIn}
          />
        </TabsContent>
      </Tabs>
      <MatchViewContext.Provider value={view}>{children}</MatchViewContext.Provider>
    </>
  );
}

function OverviewPanel({ fixture, en }: { fixture: FootballFixtureDetail; en: boolean }) {
  if (isPreMatch(fixture)) {
    return (
      <Card className="my-6">
        <CardHeader>
          <CardTitle>{en ? "Before kickoff" : "ก่อนการแข่งขัน"}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {en
              ? "Events, scores and statistics will appear when available."
              : "แมตช์นี้ยังไม่เริ่มแข่งขัน เหตุการณ์ สกอร์ และสถิติจะอัปเดตเมื่อมีข้อมูลระหว่างเกม"}
          </p>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-5 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-muted-foreground">{en ? "Kickoff" : "เวลาเริ่มแข่ง"}</dt>
              <dd className="mt-1 font-semibold">
                {fixture.state.code === "TBD"
                  ? matchStateName("TBD", en)
                  : en
                    ? matchTime(fixture.startsAt, true) + " (Bangkok)"
                    : formatKickoff(fixture.startsAt) + " · เวลาไทย"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                {en ? "Competition" : "รายการแข่งขัน"}
              </dt>
              <dd className="mt-1 font-semibold">
                {leagueLabel(fixture.league)}
                {fixture.round?.name ? ` · ${en ? "" : "รอบ "}${fixture.round.name}` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{en ? "Lineups" : "รายชื่อผู้เล่น"}</dt>
              <dd className="mt-1 font-semibold">
                {fixture.lineups.length > 0
                  ? en
                    ? `View ${fixture.lineups.length} players in Lineups`
                    : `มีข้อมูล ${fixture.lineups.length} คน · ดูในแท็บ Lineups`
                  : emptyMatchSection(fixture, "lineups", en)}
              </dd>
            </div>
            {fixture.source !== "archived" && (
              <div>
                <dt className="text-sm text-muted-foreground">{en ? "Updates" : "การอัปเดต"}</dt>
                <dd className="mt-1 font-semibold">
                  {en
                    ? "This page checks for updates every minute."
                    : "หน้านี้ตรวจข้อมูลใหม่อัตโนมัติทุก 1 นาที"}
                </dd>
              </div>
            )}
          </dl>
        </CardContent>
      </Card>
    );
  }
  const eventCheck = eventCheckLabel(fixture, en);
  const scores = fixture.scores.filter((score) => score.goals != null);
  const events = [...fixture.events].sort(
    (left, right) => (right.minute ?? 0) - (left.minute ?? 0),
  );
  return (
    <div className="grid gap-4 py-6 lg:grid-cols-12">
      <Card className="lg:col-span-8">
        <CardHeader>
          <CardTitle className="tracking-[0.04em]">Match Timeline</CardTitle>
          {eventCheck && <p className="text-sm text-muted-foreground">{eventCheck}</p>}
        </CardHeader>
        <CardContent>
          {events.length > 0 ? (
            <div className="divide-y divide-border">
              {events.map((event) => {
                const text = matchEventText(event, fixture.participants, en);
                return (
                  <article className="grid grid-cols-[3.5rem_1fr] gap-3 py-4" key={event.id}>
                    <span className="font-label text-xs font-bold text-primary">
                      {matchMinute(event.minute, event.extraMinute)}
                    </span>
                    <div>
                      <p className="font-semibold">
                        <EventPlayer
                          en={en}
                          id={event.playerName ? event.playerId : null}
                          name={text.title}
                        />
                        {event.relatedPlayerName && (
                          <>
                            {" "}
                            →{" "}
                            <EventPlayer
                              en={en}
                              id={event.relatedPlayerId}
                              name={event.relatedPlayerName}
                            />
                          </>
                        )}
                      </p>
                      {text.detail ? (
                        <p className="mt-1 text-sm text-muted-foreground">{text.detail}</p>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <StatePanel
              className="min-h-32 border-0"
              icon={Zap}
              title={
                fixture.dataStatus?.events?.state === "unsupported"
                  ? en
                    ? "The provider does not cover events for this competition."
                    : "รายการนี้ไม่มีข้อมูลเหตุการณ์จากผู้ให้บริการ"
                  : fixture.detailIssue && !fixture.dataStatus?.events
                    ? en
                      ? "Match events have not been checked yet."
                      : "ยังไม่ได้ตรวจเหตุการณ์สำหรับแมตช์นี้"
                    : en
                      ? "No events reported for this match."
                      : "ยังไม่มีรายงานเหตุการณ์สำหรับแมตช์นี้"
              }
            />
          )}
        </CardContent>
      </Card>
      <Card className="lg:col-span-4">
        <CardHeader>
          <CardTitle className="tracking-[0.04em]">Score Detail</CardTitle>
        </CardHeader>
        <CardContent>
          {scores.length > 0 ? (
            <div className="divide-y divide-border">
              {scores.map((score, index) => (
                <div
                  className="flex items-center justify-between gap-4 py-4"
                  key={`${score.description}-${score.teamId ?? score.location}-${index}`}
                >
                  <div>
                    <p className="font-label text-[0.65rem] tracking-[0.08em] text-muted-foreground uppercase">
                      {score.location ?? "Match"}
                    </p>
                    <p className="mt-1 text-sm">{score.description}</p>
                  </div>
                  <span className="font-headline text-3xl text-primary">{score.goals ?? "–"}</span>
                </div>
              ))}
            </div>
          ) : (
            <StatePanel
              className="min-h-32 border-0"
              icon={Zap}
              title={
                fixture.resultInfo ??
                (en ? "No score details available." : "ยังไม่มีรายละเอียดสกอร์")
              }
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function LineupsPanel({ fixture, en }: { fixture: FootballFixtureDetail; en: boolean }) {
  const { away, home } = getTeams(fixture);
  const teams = [home, away].filter((team): team is NonNullable<typeof team> => Boolean(team));
  return (
    <div className="grid gap-4 py-6 lg:grid-cols-2">
      {teams.map((team) => {
        const players = fixture.lineups
          .filter((player) => player.teamId === team.id)
          .sort(
            (left, right) =>
              (left.formationPosition ?? 999) - (right.formationPosition ?? 999) ||
              (left.formationField ?? "99").localeCompare(right.formationField ?? "99", "en", {
                numeric: true,
              }) ||
              (left.jerseyNumber ?? 999) - (right.jerseyNumber ?? 999),
          );
        return (
          <Card key={team.id}>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <Link
                className="font-headline text-2xl tracking-[0.03em] uppercase hover:text-primary"
                href={footballHref("team", team.id, en)}
              >
                {team.name}
              </Link>
              <Badge>{findFormation(fixture, team.id)}</Badge>
            </CardHeader>
            <CardContent>
              {players.length > 0 ? (
                <div className="space-y-4">
                  {[
                    {
                      title: en ? "Starting XI" : "ผู้เล่นตัวจริง",
                      players: players.filter((player) => player.typeId === 11),
                    },
                    {
                      title: en ? "Substitutes" : "ตัวสำรอง",
                      players: players.filter((player) => player.typeId === 12),
                    },
                    {
                      title: en ? "Other players" : "ผู้เล่นอื่น ๆ",
                      players: players.filter(
                        (player) => player.typeId !== 11 && player.typeId !== 12,
                      ),
                    },
                  ]
                    .filter((group) => group.players.length)
                    .map((group) => (
                      <section key={group.title}>
                        <h3 className="mb-2 text-sm font-semibold">{group.title}</h3>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {group.players.map((player) => (
                            <Link
                              className="flex min-w-0 items-center gap-3 border border-border bg-background px-3 py-2 hover:border-primary"
                              href={footballHref("player", player.playerId, en)}
                              key={player.id}
                            >
                              <span className="w-7 shrink-0 font-headline text-xl text-primary">
                                {player.jerseyNumber ?? "–"}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                                {player.playerName}
                              </span>
                              {player.formationField ? (
                                <span className="font-label text-[0.6rem] text-muted-foreground">
                                  {player.formationField}
                                </span>
                              ) : null}
                            </Link>
                          ))}
                        </div>
                      </section>
                    ))}
                </div>
              ) : (
                <StatePanel
                  className="min-h-32 border-0"
                  icon={Zap}
                  title={emptyMatchSection(fixture, "lineups", en)}
                />
              )}
            </CardContent>
          </Card>
        );
      })}
      {teams.length === 0 ? (
        <Card className="lg:col-span-2">
          <CardContent>
            <StatePanel
              className="min-h-32 border-0"
              icon={Zap}
              title="ยังไม่มีข้อมูลทีมและรายชื่อผู้เล่น"
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function StatsPanel({ fixture, en }: { fixture: FootballFixtureDetail; en: boolean }) {
  const { away, home } = getTeams(fixture);
  const groups = new Map<string, { label: string; values: Map<number, number | string | null> }>();
  for (const statistic of fixture.statistics) {
    const key = statistic.typeCode ?? String(statistic.typeId);
    const group = groups.get(key) ?? {
      label: statistic.typeName ?? statistic.typeCode ?? `Statistic ${statistic.typeId}`,
      values: new Map(),
    };
    group.values.set(statistic.teamId, statistic.value);
    groups.set(key, group);
  }

  return (
    <Card className="my-6">
      <CardHeader className="grid grid-cols-[1fr_2fr_1fr] items-center gap-3 text-center">
        <p className="truncate font-headline text-xl uppercase">{home?.name ?? "Home"}</p>
        <h2 className="font-label text-xs tracking-[0.12em] text-muted-foreground uppercase">
          Match Statistics
        </h2>
        <p className="truncate font-headline text-xl uppercase">{away?.name ?? "Away"}</p>
      </CardHeader>
      <CardContent>
        {groups.size > 0 ? (
          <div className="divide-y divide-border">
            {[...groups.entries()].map(([key, group]) => {
              const leftValue = home ? group.values.get(home.id) : null;
              const rightValue = away ? group.values.get(away.id) : null;
              const leftNumber = Number.parseFloat(String(leftValue ?? ""));
              const rightNumber = Number.parseFloat(String(rightValue ?? ""));
              const total =
                Number.isFinite(leftNumber) && Number.isFinite(rightNumber)
                  ? Math.abs(leftNumber) + Math.abs(rightNumber)
                  : 0;
              const leftWidth = total > 0 ? (Math.abs(leftNumber) / total) * 100 : 50;
              return (
                <div className="py-4" key={key}>
                  <div className="grid grid-cols-[1fr_2fr_1fr] items-center gap-3 text-center">
                    <span className="font-headline text-2xl">{leftValue ?? "–"}</span>
                    <span className="text-sm text-muted-foreground">{group.label}</span>
                    <span className="font-headline text-2xl">{rightValue ?? "–"}</span>
                  </div>
                  {total > 0 ? (
                    <div className="mt-2 flex h-1 bg-surface-elevated">
                      <div className="h-full bg-primary" style={{ width: `${leftWidth}%` }} />
                      <div className="h-full flex-1 bg-muted-foreground" />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <StatePanel
            className="min-h-32 border-0"
            icon={Zap}
            title={emptyMatchSection(fixture, "statistics", en)}
          />
        )}
      </CardContent>
    </Card>
  );
}

function AiTacticsPanel({
  en,
  analysis,
  error,
  fixture,
  isWorking,
  loginNext,
  onRequest,
  quota,
  recheck,
  signedIn,
}: {
  en: boolean;
  analysis: Analysis | null;
  error: string | null;
  fixture: FootballFixtureDetail;
  isWorking: boolean;
  loginNext: string;
  onRequest: () => void;
  quota: number | null;
  recheck: boolean;
  signedIn: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 py-6 lg:grid-cols-12">
      <div className="flex flex-col gap-4 lg:col-span-8">
        {analysis ? (
          <p className="text-xs text-muted-foreground">
            {isWorking || recheck || error
              ? en
                ? "Previous analysis"
                : "บทวิเคราะห์ก่อนหน้า"
              : en
                ? "Analyzed"
                : "วิเคราะห์เมื่อ"}{" "}
            <time dateTime={analysis.generatedAt}>
              {en
                ? matchTime(analysis.generatedAt, true) + " (Bangkok)"
                : formatKickoff(analysis.generatedAt)}
            </time>
          </p>
        ) : null}
        {fixture.momentum.length > 0 || analysis?.momentum.length ? (
          <MomentumChart en={en} analysis={analysis} fixture={fixture} />
        ) : null}
        <TacticalStructure en={en} analysis={analysis} fixture={fixture} />
        {analysis ? <AiExplanation analysis={analysis} fixture={fixture} en={en} /> : null}
      </div>
      <AiLiveFeed
        en={en}
        analysis={analysis}
        error={error}
        fixture={fixture}
        isWorking={isWorking}
        loginNext={loginNext}
        onRequest={onRequest}
        quota={quota}
        recheck={recheck}
        signedIn={signedIn}
      />
    </div>
  );
}

function MomentumChart({
  en,
  analysis,
  fixture,
}: {
  en: boolean;
  analysis: Analysis | null;
  fixture: FootballFixtureDetail;
}) {
  const { away, home } = getTeams(fixture);
  const duration = Math.max(
    fixture.lengthMinutes ?? 90,
    fixture.elapsed ?? 0,
    ...fixture.momentum.map((point) => point.minute + (point.extraMinute ?? 0)),
    90,
  );
  const momentum = fixture.momentum.map((point) => ({
    explanation: `${en ? "Attacking momentum" : "โมเมนตัมเกมรุก"} ${point.value.toFixed(0)} / 100`,
    intensity: Math.min(100, Math.max(0, point.value)),
    key: `momentum-${point.id}`,
    minute: point.minute + (point.extraMinute ?? 0),
    teamId: point.teamId,
  }));
  const points = momentum
    .slice()
    .sort((left, right) => left.minute - right.minute)
    .map((point) => {
      const x = Math.min(1000, Math.max(0, (point.minute / duration) * 1000));
      const direction = point.teamId === home?.id ? -1 : point.teamId === away?.id ? 1 : 0;
      const y = 90 + direction * Math.min(78, point.intensity * 0.78);
      return { ...point, x, y };
    });

  return (
    <Card className="goal-news-ai-glow overflow-hidden bg-surface/70 backdrop-blur-xl">
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle className="flex items-center gap-2 tracking-[0.04em]">
          <Activity className="size-5 text-primary" />
          {en ? "Attacking momentum" : "โมเมนตัมเกมรุก"}
        </CardTitle>
        <span className="font-label text-[0.6rem] tracking-[0.08em] text-muted-foreground uppercase">
          GOAL · {en ? "Estimated from match statistics" : "คะแนนประมาณการจากสถิติ"}
        </span>
      </CardHeader>
      <CardContent className="p-5">
        {points.length > 0 ? (
          <div>
            <div className="grid grid-cols-[3.5rem_1fr_3.5rem] items-center gap-3">
              <span className="truncate text-right font-label text-[0.6rem] text-primary">
                {home?.shortCode ?? "HOME"}
              </span>
              <div className="relative h-52 overflow-hidden border-b border-l border-border bg-background/50">
                <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-border" />
                <svg
                  aria-label={en ? "Match momentum chart" : "กราฟโมเมนตัมการแข่งขัน"}
                  className="absolute inset-0 h-full w-full overflow-visible"
                  preserveAspectRatio="none"
                  role="img"
                  viewBox="0 0 1000 180"
                >
                  {points.map((point) => (
                    <circle
                      cx={point.x}
                      cy={point.y}
                      fill={point.teamId === away?.id ? "#ffb4ab" : "#eaea00"}
                      key={point.key}
                      r="7"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              </div>
              <span className="truncate font-label text-[0.6rem] text-[#ffb4ab]">
                {away?.shortCode ?? "AWAY"}
              </span>
            </div>
            <div className="ml-[4.25rem] mr-[4.25rem] mt-2 flex justify-between font-label text-[0.55rem] text-muted-foreground">
              <span>0&apos;</span>
              <span>HT</span>
              <span>{duration}&apos;</span>
            </div>
          </div>
        ) : (
          <StatePanel
            className="min-h-32 border-0"
            icon={Zap}
            title={
              en
                ? "Not enough data to estimate momentum"
                : "ยังไม่มีสถิติต่อเนื่องเพียงพอคำนวณโมเมนตัม"
            }
            description={
              en
                ? "Momentum requires at least two match updates close together."
                : "ต้องมีสถิติอย่างน้อยสองช่วงเวลาระหว่างการแข่งขัน การอัปเดตห่างกันมากจะไม่สร้างค่าประมาณ"
            }
          />
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          {en
            ? "This score tracks changes in shots, shots on target and corners. It does not measure xG or scoring probability. Gaps indicate insufficient data."
            : "คะแนนจากการเปลี่ยนแปลงจำนวนยิง ยิงตรงกรอบ และเตะมุม ไม่ใช่โอกาสทำประตูหรือ xG จุดที่ขาดหายหมายถึงไม่มีข้อมูลเพียงพอ"}
        </p>
        {analysis?.momentum.length ? (
          <ul
            className="mt-3 space-y-2 text-sm text-muted-foreground"
            aria-label={en ? "AI observations" : "ข้อสังเกตจาก AI"}
          >
            {analysis.momentum.map((point, index) => (
              <li key={index}>
                AI · {point.minute}′ {point.explanation}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function TacticalStructure({
  en,
  analysis,
  fixture,
}: {
  en: boolean;
  analysis: Analysis | null;
  fixture: FootballFixtureDetail;
}) {
  const { away, home } = getTeams(fixture);
  const sides = [
    { ai: analysis?.tactical.home, team: home },
    { ai: analysis?.tactical.away, team: away },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="tracking-[0.04em]">Tactical Structure</CardTitle>
        <p className="mt-1 text-xs text-muted-foreground">
          {en
            ? "Formations and lineups for both teams"
            : "แผนการเล่นและรายชื่อผู้เล่นของทั้งสองทีม"}
        </p>
      </CardHeader>
      <CardContent className="grid gap-4 p-4 sm:p-5 md:grid-cols-2">
        {sides.map(({ ai: sideAnalysis, team }, index) => {
          const players = fixture.lineups
            .filter((player) => player.teamId === team?.id && player.typeId === 11)
            .sort(
              (left, right) => (left.formationPosition ?? 999) - (right.formationPosition ?? 999),
            )
            .slice(0, 11);
          return (
            <article
              className="relative overflow-hidden border border-border bg-background p-4"
              key={team?.id ?? index}
            >
              <div aria-hidden="true" className="absolute inset-4 border border-white/5" />
              <div className="relative">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="truncate font-headline text-2xl uppercase">
                    {team?.name ?? "Team"}
                  </h3>
                  <Badge>{sideAnalysis?.formation ?? findFormation(fixture, team?.id)}</Badge>
                </div>
                {sideAnalysis?.style ? (
                  <p className="mt-3 min-h-12 text-sm leading-6 text-foreground-warm">
                    {sideAnalysis.style}
                  </p>
                ) : null}
                {players.length > 0 ? (
                  <div className="mt-4 flex min-h-36 flex-wrap content-center justify-center gap-2 border-y border-white/5 py-4">
                    {players.map((player) => (
                      <Link
                        className="flex items-center gap-1 border border-border bg-surface px-2 py-1 font-label text-[0.55rem] hover:border-primary hover:text-primary"
                        href={footballHref("player", player.playerId, en)}
                        key={player.id}
                        title={player.formationField ?? undefined}
                      >
                        <span className="text-primary">{player.jerseyNumber ?? "–"}</span>
                        {player.playerName}
                      </Link>
                    ))}
                  </div>
                ) : null}
                {sideAnalysis ? (
                  <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                    <div>
                      <p className="font-label text-[0.6rem] text-primary uppercase">Strengths</p>
                      <ul className="mt-2 space-y-1 text-muted-foreground">
                        {sideAnalysis.strengths.map((strength) => (
                          <li key={strength}>+ {strength}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="font-label text-[0.6rem] text-[#ffb4ab] uppercase">
                        Weaknesses
                      </p>
                      <ul className="mt-2 space-y-1 text-muted-foreground">
                        {sideAnalysis.weaknesses.map((weakness) => (
                          <li key={weakness}>– {weakness}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
        {analysis?.tactical.changes.length ? (
          <div className="border-l-2 border-primary bg-primary/5 p-4 md:col-span-2">
            <p className="font-label text-[0.6rem] tracking-[0.1em] text-primary uppercase">
              Tactical changes detected
            </p>
            <ul className="mt-2 space-y-2 text-sm leading-6 text-foreground-warm">
              {analysis.tactical.changes.map((change) => (
                <li key={change}>• {change}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AiExplanation({
  analysis,
  fixture,
  en,
}: {
  analysis: Analysis;
  fixture: FootballFixtureDetail;
  en: boolean;
}) {
  const ratings = matchPlayerRatings(fixture, analysis.playerRatings);
  const title = en ? "AI player ratings" : "คะแนนนักเตะจาก AI";
  return (
    <Card>
      <CardHeader>
        <p className="font-label text-[0.6rem] tracking-[0.12em] text-primary uppercase">
          AI Explain Match · Confidence {Math.round(analysis.confidence * 100)}%
        </p>
        <h2 className="mt-2 font-headline text-3xl tracking-[0.03em] uppercase">
          {analysis.summary.headline}
        </h2>
      </CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-2">
        <div>
          <p className="text-sm leading-7 text-foreground-warm">{analysis.summary.short}</p>
          <p className="mt-4 text-sm leading-7">{analysis.explanation.whyResult}</p>
        </div>
        <ul className="space-y-2 text-sm leading-6 text-muted-foreground">
          {analysis.explanation.decidingFactors.map((factor) => (
            <li className="border-l border-primary pl-3" key={factor}>
              {factor}
            </li>
          ))}
        </ul>
        {analysis.summary.keyMoments.length > 0 && (
          <section className="md:col-span-2">
            <h3 className="font-semibold">{en ? "Key moments" : "จังหวะสำคัญ"}</h3>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-foreground-warm marker:text-primary">
              {analysis.summary.keyMoments.map((moment, index) => (
                <li key={index}>{moment}</li>
              ))}
            </ul>
          </section>
        )}
        {ratings.length > 0 && (
          <section aria-label={title} className="md:col-span-2">
            <h3 className="font-semibold">{title}</h3>
            <ul className="mt-2 divide-y divide-border">
              {ratings.map((player) => (
                <li
                  key={player.playerId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3"
                >
                  <Link
                    href={footballHref("player", player.playerId, en)}
                    prefetch={false}
                    className="w-fit max-w-full break-words font-semibold text-primary hover:underline"
                  >
                    {player.playerName}
                  </Link>
                  <span className="font-label tabular-nums text-primary">
                    {player.rating.toFixed(1)}
                    <span className="text-xs text-muted-foreground"> / 10</span>
                  </span>
                  <p className="col-span-2 text-sm leading-6 text-muted-foreground">
                    {player.reasons.join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  );
}

function AiLiveFeed({
  en,
  analysis,
  error,
  fixture,
  isWorking,
  loginNext,
  onRequest,
  quota,
  recheck,
  signedIn,
}: {
  en: boolean;
  analysis: Analysis | null;
  error: string | null;
  fixture: FootballFixtureDetail;
  isWorking: boolean;
  loginNext: string;
  onRequest: () => void;
  quota: number | null;
  recheck: boolean;
  signedIn: boolean;
}) {
  const messages = aiMessages[en ? "en" : "th"];
  const items = [
    ...(analysis?.momentum.map((point) => ({
      key: `ai-${point.minute}-${point.explanation}`,
      kind: "ai" as const,
      minute: point.minute,
      text: point.explanation,
    })) ?? []),
    ...fixture.events.map((event) => {
      const { title, detail } = matchEventText(event, fixture.participants, en);
      return {
        key: `event-${event.id}`,
        kind: "event" as const,
        minute: event.minute,
        extraMinute: event.extraMinute,
        text: [[title, event.relatedPlayerName].filter(Boolean).join(" → "), detail]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ].sort((left, right) => (right.minute ?? -1) - (left.minute ?? -1));

  return (
    <Card className="flex min-h-[42rem] flex-col lg:col-span-4">
      <CardHeader className="flex flex-row items-center justify-between gap-3 bg-surface-elevated">
        <CardTitle className="flex items-center gap-2 tracking-[0.04em]">
          <BrainCircuit className="size-5 text-primary" /> AI Live Feed
        </CardTitle>
        <span
          className={`size-2 rounded-full bg-primary ${fixture.isLive || isWorking ? "goal-live-pulse" : ""}`}
        />
      </CardHeader>
      <ScrollArea className="h-[34rem] flex-1">
        <CardContent className="p-4">
          {analysis ? (
            <div className="mb-4 border-l-2 border-primary bg-primary/5 p-4">
              <p className="font-label text-[0.6rem] tracking-[0.1em] text-primary uppercase">
                AI Match Summary
              </p>
              <p className="mt-2 text-sm leading-6">{analysis.summary.short}</p>
            </div>
          ) : null}
          {items.length > 0 ? (
            <div className="divide-y divide-border">
              {items.slice(0, 24).map((item) => (
                <article
                  className={
                    item.kind === "ai"
                      ? "border-l-2 border-primary bg-surface-elevated p-4"
                      : "grid grid-cols-[3rem_1fr] gap-3 py-4"
                  }
                  key={item.key}
                >
                  {item.kind === "ai" ? (
                    <>
                      <p className="font-label text-[0.6rem] tracking-[0.1em] text-primary uppercase">
                        {item.minute}&apos; · Momentum shift
                      </p>
                      <p className="mt-2 text-sm leading-6">{item.text}</p>
                    </>
                  ) : (
                    <>
                      <span className="font-label text-xs text-muted-foreground">
                        {matchMinute(item.minute, item.extraMinute)}
                      </span>
                      <p className="text-sm leading-6 text-foreground-warm">{item.text}</p>
                    </>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <StatePanel
              className="min-h-32 border-0"
              icon={Zap}
              title={
                isWorking
                  ? en
                    ? "Preparing analysis"
                    : "กำลังจัดทำบทวิเคราะห์"
                  : analysis
                    ? en
                      ? "Waiting for more match events"
                      : "รอข้อมูลเหตุการณ์เพิ่มเติม"
                    : en
                      ? "AI match analysis"
                      : "บทวิเคราะห์ AI สำหรับแมตช์นี้"
              }
              description={
                isWorking
                  ? en
                    ? "The analysis will appear here when it is ready."
                    : "ผลวิเคราะห์จะแสดงเมื่อประมวลผลเสร็จ"
                  : analysis
                    ? en
                      ? "Match events will appear here as they are reported."
                      : "เหตุการณ์จะอัปเดตเมื่อมีรายงานจากการแข่งขัน"
                    : en
                      ? signedIn
                        ? "Request an analysis based on available match data."
                        : "Sign in to request an analysis based on available match data."
                      : "กดวิเคราะห์แมตช์นี้เพื่อขอบทวิเคราะห์จากข้อมูลที่มี หรือเข้าสู่ระบบเพื่อเริ่มใช้งาน"
              }
            />
          )}
        </CardContent>
      </ScrollArea>
      <div className="border-t border-border bg-surface-elevated p-4">
        {error ? (
          <Alert className="mb-3" variant="destructive">
            <CircleAlert />
            <AlertDescription className="text-current">{error}</AlertDescription>
          </Alert>
        ) : null}
        {signedIn || recheck ? (
          <Button className="w-full rounded-none" disabled={isWorking} onClick={onRequest}>
            {isWorking ? (
              <>
                <Spinner /> {en ? "Analyzing…" : "AI กำลังวิเคราะห์…"}
              </>
            ) : (
              <>
                <RefreshCw />{" "}
                {recheck
                  ? messages.recheck
                  : analysis
                    ? en
                      ? "Update analysis"
                      : "อัปเดต AI Analysis"
                    : en
                      ? "Analyze this match"
                      : "วิเคราะห์แมตช์นี้"}
              </>
            )}
          </Button>
        ) : (
          <Button asChild className="w-full rounded-none">
            <Link href={`/login?next=${encodeURIComponent(loginNext)}`}>
              <Sparkles /> {en ? "Sign in to use AI Tactics" : "เข้าสู่ระบบเพื่อใช้ AI Tactics"}
            </Link>
          </Button>
        )}
        {signedIn && quota != null ? (
          <p role="status" className="mt-3 text-center text-xs text-muted-foreground">
            {messages.remaining(quota)}
          </p>
        ) : null}
        <p className="mt-3 text-center text-[0.65rem] leading-5 text-muted-foreground">
          {en
            ? "AI uses verified match data and can make mistakes."
            : "AI ใช้เฉพาะข้อมูล Match API ที่ตรวจสอบได้และอาจคลาดเคลื่อน"}
        </p>
      </div>
    </Card>
  );
}
