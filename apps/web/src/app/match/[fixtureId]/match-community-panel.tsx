"use client";

import {
  cheerForMatchTeam,
  followMatch,
  getMatchFanHeatmap,
  listMyMatchFollows,
  unfollowMatch,
  type FanHeatmapResponse,
} from "@goal-app/api-client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useCommunityUser } from "@/components/community/use-community-user";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { configureGoalBrowserApi } from "@/lib/api-browser";

type Team = { id: number; name: string };

export function canCheer(startsAt: string, now: number) {
  const kickoff = Date.parse(startsAt);
  return kickoff >= now - 12 * 3_600_000 && kickoff <= now + 24 * 3_600_000;
}

export function MatchCommunityPanel({
  fixtureId,
  teams,
  startsAt,
}: {
  fixtureId: number;
  teams: Team[];
  startsAt: string;
}) {
  const userId = useCommunityUser();
  return (
    <FanPanel
      key={`${fixtureId}:${startsAt}:${userId ?? "guest"}`}
      startsAt={startsAt}
      fixtureId={fixtureId}
      teams={teams}
      signedIn={Boolean(userId)}
    />
  );
}

function FanPanel({
  fixtureId,
  startsAt,
  teams,
  signedIn,
}: {
  fixtureId: number;
  startsAt: string;
  teams: Team[];
  signedIn: boolean;
}) {
  const [heatmap, setHeatmap] = useState<FanHeatmapResponse | null>(null);
  const [heatmapError, setHeatmapError] = useState(false);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [followError, setFollowError] = useState(false);
  const [followAttempt, setFollowAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const revision = useRef(0);
  const [open, setOpen] = useState(() => canCheer(startsAt, Date.now()));

  useEffect(() => {
    const kickoff = Date.parse(startsAt);
    const boundary = open ? kickoff + 12 * 3_600_000 + 1 : kickoff - 24 * 3_600_000;
    if (!Number.isFinite(boundary) || (!open && Date.now() > kickoff + 12 * 3_600_000)) return;
    const check = () => setOpen(canCheer(startsAt, Date.now()));
    // Browsers cap a single timer at ~24.8 days. Far-future fixtures can wait
    // for the next visibility change or scheduled page refresh.
    const delay = boundary - Date.now();
    const timer = delay < 2_147_483_647 ? window.setTimeout(check, Math.max(0, delay)) : undefined;
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [open, startsAt]);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    const { signal } = controller;
    void listMyMatchFollows({ signal })
      .then(({ data }) => {
        if (!signal.aborted) setFollowing(data.some((follow) => follow.fixtureId === fixtureId));
      })
      .catch(() => {
        if (!signal.aborted) setFollowError(true);
      });
    return () => controller.abort();
  }, [fixtureId, signedIn, followAttempt]);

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
    if (!open || !selectedTeam || !signedIn) return;
    const controller = new AbortController();
    const { signal } = controller;
    const heartbeat = window.setInterval(() => {
      if (document.hidden || !canCheer(startsAt, Date.now())) return;
      const version = revision.current;
      void cheerForMatchTeam(fixtureId, { teamId: selectedTeam }, { signal })
        .then((data) => {
          if (signal.aborted || version !== revision.current) return;
          setHeatmap(data);
          setHeatmapError(false);
        })
        .catch(() => {
          if (!signal.aborted && version === revision.current) {
            setSelectedTeam(null);
            setMessage("เชียร์ต่อเนื่องไม่สำเร็จ กรุณาเลือกทีมอีกครั้ง");
          }
        });
    }, 4 * 60_000);
    return () => {
      controller.abort();
      window.clearInterval(heartbeat);
    };
  }, [fixtureId, open, selectedTeam, signedIn, startsAt]);

  const toggleFollow = async () => {
    if (followError) {
      setFollowError(false);
      setFollowAttempt((value) => value + 1);
      return;
    }
    if (busy || following === null) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = following
        ? await unfollowMatch(fixtureId)
        : await followMatch(fixtureId, {
            liveAlertsDuringQuietHours: false,
            notificationsEnabled: true,
          });
      setFollowing(result.active);
    } catch {
      setMessage("อัปเดตการ Follow ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const cheer = async (teamId: number) => {
    if (busy || !signedIn || !open) return;
    setBusy(true);
    setMessage(null);
    revision.current += 1;
    try {
      const data = await cheerForMatchTeam(fixtureId, { teamId });
      revision.current += 1;
      setHeatmap(data);
      setHeatmapError(false);
      setSelectedTeam(teamId);
    } catch {
      setMessage("ส่งแรงเชียร์ไม่สำเร็จ");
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
        {signedIn ? (
          <Button
            disabled={busy || (following === null && !followError)}
            onClick={toggleFollow}
            type="button"
            variant={following ? "outline" : "default"}
          >
            {followError
              ? "โหลดสถานะ Follow อีกครั้ง"
              : following === null
                ? "กำลังโหลด…"
                : following
                  ? "Following ✓"
                  : "Follow match"}
          </Button>
        ) : (
          <Link className="text-sm text-primary" href={`/login?next=/match/${fixtureId}`}>
            เข้าสู่ระบบเพื่อ Follow และเชียร์
          </Link>
        )}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {!open
          ? "เปิดให้เชียร์ตั้งแต่ 24 ชั่วโมงก่อนแข่ง จนถึง 12 ชั่วโมงหลังเริ่มเกม"
          : heatmapError
            ? "ข้อมูลการเชียร์อาจล่าช้า"
            : heatmap
              ? `ผู้เชียร์ที่ active ใน 5 นาทีล่าสุด ${heatmap.totalSupporters} คน`
              : "กำลังโหลดข้อมูลการเชียร์…"}{" "}
        · แสดงเฉพาะยอดรวม
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {teams.map((team) => {
          const total = open ? heatmap?.teams.find((item) => item.teamId === team.id) : undefined;
          return (
            <Button
              className="h-auto w-full flex-col items-stretch overflow-hidden border-border bg-background p-0 text-left font-body normal-case tracking-normal"
              disabled={!signedIn || !open || busy}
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
      {message && (
        <Alert className="mt-4" variant="destructive">
          <AlertDescription className="text-current">{message}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
