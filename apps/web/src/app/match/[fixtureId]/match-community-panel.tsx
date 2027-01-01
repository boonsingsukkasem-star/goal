"use client";

import {
  ApiRequestError,
  memberRead,
  memberRequest,
  cheerForMatchTeam,
  followMatch,
  getMatchFanHeatmap,
  listMyMatchFollows,
  unfollowMatch,
  type FanHeatmapResponse,
} from "@goal-app/api-client";
import { canCheer, nextCheerBoundary } from "@goal-app/config";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useCommunityUser } from "@/components/community/use-community-user";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import { matchViewHref } from "../match-ai-link";
import { useMatchView } from "./match-view";

const fanErrors = {
  keepCheering: {
    en: "Could not keep cheering. Select your team again.",
    th: "เชียร์ต่อเนื่องไม่สำเร็จ กรุณาเลือกทีมอีกครั้ง",
  },
  follow: { en: "Could not update this follow.", th: "อัปเดตการ Follow ไม่สำเร็จ" },
  cheer: { en: "Could not send your cheer.", th: "ส่งแรงเชียร์ไม่สำเร็จ" },
};
type Team = { id: number; name: string };

export function MatchCommunityPanel({
  fixtureId,
  newsLanguage,
  teams,
  startsAt,
}: {
  fixtureId: number;
  newsLanguage?: "en" | "th";
  teams: Team[];
  startsAt: string;
}) {
  const userId = useCommunityUser();
  const view = useMatchView();
  const target = matchViewHref(fixtureId, view, newsLanguage);
  return (
    <FanPanel
      key={`${fixtureId}:${startsAt}:${userId ?? "guest"}`}
      en={view.language === "en"}
      startsAt={startsAt}
      fixtureId={fixtureId}
      loginNext={target.includes("?") ? encodeURIComponent(target) : target}
      teams={teams}
      userId={userId}
    />
  );
}

function FanPanel({
  en,
  fixtureId,
  loginNext,
  startsAt,
  teams,
  userId,
}: {
  fixtureId: number;
  en: boolean;
  loginNext: string;
  startsAt: string;
  teams: Team[];
  userId: string | null | undefined;
}) {
  const [heatmap, setHeatmap] = useState<FanHeatmapResponse | null>(null);
  const [heatmapError, setHeatmapError] = useState(false);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [full, setFull] = useState(false);
  const [followError, setFollowError] = useState(false);
  const [followAttempt, setFollowAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<number | null>(null);
  const [message, setMessage] = useState<keyof typeof fanErrors | null>(null);
  const revision = useRef(0);
  const [open, setOpen] = useState(() => canCheer(startsAt, Date.now()));

  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setOpen(canCheer(startsAt, now));
      const boundary = nextCheerBoundary(startsAt, now);
      if (boundary !== null)
        timer = window.setTimeout(check, Math.min(2_147_483_647, boundary - now));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [startsAt]);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void memberRead(signal, async (requestSignal) =>
      listMyMatchFollows(await memberRequest(userId, createSupabaseBrowserClient(), requestSignal)),
    )
      .then(({ data }) => {
        if (!signal.aborted) setFollowing(data.some((follow) => follow.fixtureId === fixtureId));
      })
      .catch(() => {
        if (!signal.aborted) setFollowError(true);
      });
    return () => controller.abort();
  }, [fixtureId, userId, followAttempt]);

  useEffect(() => {
    if (!open) return;
    const supabase = configureGoalBrowserApi({ optionalAuth: true });
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    const refresh = () => {
      if (reading || signal.aborted || document.hidden) return;
      reading = true;
      const version = revision.current;
      void getMatchFanHeatmap(fixtureId, { signal })
        .then((data) => {
          if (signal.aborted || version !== revision.current) return;
          setHeatmap(data);
          setHeatmapError(false);
        })
        .catch(() => {
          if (!signal.aborted && version === revision.current) setHeatmapError(true);
        })
        .finally(() => {
          reading = false;
        });
    };
    refresh();
    const channel = supabase
      ?.channel(`fan-heatmap:${fixtureId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          filter: `fixture_id=eq.${fixtureId}`,
          schema: "public",
          table: "fixture_fan_heatmap_totals",
        },
        refresh,
      )
      .subscribe();
    const fallback = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(fallback);
      document.removeEventListener("visibilitychange", refresh);
      if (channel) void supabase?.removeChannel(channel);
    };
  }, [fixtureId, open]);

  useEffect(() => {
    if (!open || !selectedTeam || !userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const heartbeat = window.setInterval(() => {
      if (document.hidden || !canCheer(startsAt, Date.now())) return;
      const version = revision.current;
      void memberRequest(userId, createSupabaseBrowserClient(), signal)
        .then((options) => cheerForMatchTeam(fixtureId, { teamId: selectedTeam }, options))
        .then((data) => {
          if (signal.aborted || version !== revision.current) return;
          setHeatmap(data);
          setHeatmapError(false);
        })
        .catch(() => {
          if (!signal.aborted && version === revision.current) {
            setSelectedTeam(null);
            setMessage("keepCheering");
          }
        });
    }, 4 * 60_000);
    return () => {
      controller.abort();
      window.clearInterval(heartbeat);
    };
  }, [fixtureId, open, selectedTeam, userId, startsAt]);

  const toggleFollow = async () => {
    setFull(false);
    if (followError) {
      setFollowError(false);
      setFollowAttempt((value) => value + 1);
      return;
    }
    if (busy || following === null) return;
    setBusy(true);
    setMessage(null);
    try {
      const options = await memberRequest(userId, createSupabaseBrowserClient());
      const result = following
        ? await unfollowMatch(fixtureId, options)
        : await followMatch(fixtureId, {}, options);
      setFollowing(result.active);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "MATCH_FOLLOWS_FULL") setFull(true);
      else setMessage("follow");
    } finally {
      setBusy(false);
    }
  };

  const cheer = async (teamId: number) => {
    if (busy || !userId || !open) return;
    setBusy(true);
    setMessage(null);
    revision.current += 1;
    try {
      const data = await cheerForMatchTeam(
        fixtureId,
        { teamId },
        await memberRequest(userId, createSupabaseBrowserClient()),
      );
      revision.current += 1;
      setHeatmap(data);
      setHeatmapError(false);
      setSelectedTeam(teamId);
    } catch {
      setMessage("cheer");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-5 rounded-3xl border border-primary/25 bg-surface p-6 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-label text-xs tracking-[0.18em] text-primary uppercase">
            Live community
          </p>
          <h2 className="mt-1 font-headline text-3xl font-bold">Fan Heatmap</h2>
        </div>
        {userId ? (
          <Button
            disabled={busy || (following === null && !followError)}
            onClick={toggleFollow}
            type="button"
            variant={following ? "outline" : "default"}
          >
            {followError
              ? en
                ? "Retry follow status"
                : "โหลดสถานะ Follow อีกครั้ง"
              : following === null
                ? en
                  ? "Loading…"
                  : "กำลังโหลด…"
                : following
                  ? "Following ✓"
                  : "Follow match"}
          </Button>
        ) : (
          <Link className="text-sm text-primary" href={`/login?next=${loginNext}`}>
            {en ? "Sign in to follow and cheer" : "เข้าสู่ระบบเพื่อ Follow และเชียร์"}
          </Link>
        )}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {!open
          ? en
            ? "Cheering opens 24 hours before kickoff and closes 12 hours after kickoff."
            : "เปิดให้เชียร์ตั้งแต่ 24 ชั่วโมงก่อนแข่ง จนถึง 12 ชั่วโมงหลังเริ่มเกม"
          : heatmapError
            ? en
              ? "Support totals may be delayed"
              : "ข้อมูลการเชียร์อาจล่าช้า"
            : heatmap
              ? en
                ? `Active supporters in the last 5 minutes: ${heatmap.totalSupporters}`
                : `ผู้เชียร์ที่ active ใน 5 นาทีล่าสุด ${heatmap.totalSupporters} คน`
              : en
                ? "Loading support totals…"
                : "กำลังโหลดข้อมูลการเชียร์…"}{" "}
        · {en ? "Totals only" : "แสดงเฉพาะยอดรวม"}
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {teams.map((team) => {
          const total = open ? heatmap?.teams.find((item) => item.teamId === team.id) : undefined;
          return (
            <Button
              className="h-auto w-full flex-col items-stretch overflow-hidden border-border bg-background p-0 text-left font-body normal-case tracking-normal"
              disabled={!userId || !open || busy}
              aria-pressed={open && selectedTeam === team.id}
              key={team.id}
              onClick={() => cheer(team.id)}
              type="button"
              variant="outline"
            >
              <div className="p-4">
                <span className="font-semibold">
                  {team.name}
                  {open && selectedTeam === team.id ? " ✓" : ""}
                </span>
                <span className="float-right font-headline text-2xl text-primary">
                  {total ? `${total.percentage}%` : "–"}
                </span>
                <p className="mt-1 text-xs text-muted-foreground">
                  {total?.supporters ?? "–"} supporters
                </p>
              </div>
              <Progress
                aria-label={`${team.name} fan support`}
                className="h-1.5 rounded-none bg-surface-elevated"
                value={total?.percentage ?? 0}
              />
            </Button>
          );
        })}
      </div>
      {full && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {en
            ? "You follow 200 matches. Unfollow one to add another."
            : "ติดตามครบ 200 แมตช์แล้ว เลิกติดตามแมตช์เดิมก่อนเพิ่มใหม่"}{" "}
          <Link
            className="text-primary underline"
            href={en ? "/community?language=en#followed-matches" : "/community#followed-matches"}
          >
            {en ? "Manage followed matches" : "จัดการแมตช์ที่ติดตาม"}
          </Link>
        </p>
      )}
      {message && (
        <Alert className="mt-4" variant="destructive">
          <AlertDescription className="text-current">
            {fanErrors[message][en ? "en" : "th"]}
          </AlertDescription>
        </Alert>
      )}
    </section>
  );
}
