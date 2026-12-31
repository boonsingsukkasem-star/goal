import type { FanHeatmapResponse } from "@goal-app/api-client";
import { canCheer, nextCheerBoundary } from "@goal-app/config";
import { Link, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { registerPushAfterFollow } from "@/lib/notifications/register";

type Team = { id: number; name: string };

type Props = { fixtureId: number; startsAt: string; teams: Team[] };
export function MatchCommunityPanel(props: Props) {
  const { session } = useAuth();
  const userId = session?.user.id;
  return (
    <FanPanel
      key={`${props.fixtureId}:${props.startsAt}:${userId ?? "guest"}`}
      {...props}
      userId={userId}
    />
  );
}

function FanPanel({ fixtureId, teams, startsAt, userId }: Props & { userId: string | undefined }) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(
    () => !AppState.currentState || AppState.currentState === "active",
  );
  const [open, setOpen] = useState(() => canCheer(startsAt, Date.now()));
  const active = focused && foreground && open;
  const revision = useRef(0);
  const [cheering, setCheering] = useState(false);
  const [checking, setChecking] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [heatmapFailed, setHeatmapFailed] = useState(false);
  const [heatmap, setHeatmap] = useState<FanHeatmapResponse | null>(null);
  const [following, setFollowing] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setForeground(state === "active"),
    );
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!focused || !foreground) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function check() {
      const now = Date.now();
      setOpen(canCheer(startsAt, now));
      const boundary = nextCheerBoundary(startsAt, now);
      if (boundary !== null) timer = setTimeout(check, Math.min(2_147_483_647, boundary - now));
    }
    check();
    return () => clearTimeout(timer);
  }, [focused, foreground, startsAt]);

  useEffect(() => {
    if (!focused || !userId) return;
    setChecking(true);
    setFailed(false);
    let active = true;
    void goalApi
      .listMyMatchFollows()
      .then(({ data }) => {
        if (active) setFollowing(data.some((follow) => follow.fixtureId === fixtureId));
      })
      .catch(() => active && setFailed(true))
      .finally(() => active && setChecking(false));
    return () => {
      active = false;
    };
  }, [fixtureId, focused, retry, userId]);

  useEffect(() => {
    if (!active || !canCheer(startsAt, Date.now())) {
      setSelectedTeam(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    const refresh = () => {
      if (reading || signal.aborted || !canCheer(startsAt, Date.now())) return;
      reading = true;
      const version = revision.current;
      void goalApi
        .getMatchFanHeatmap(fixtureId, { signal })
        .then((next) => {
          if (signal.aborted || version !== revision.current) return;
          setHeatmap(next);
          setHeatmapFailed(false);
        })
        .catch(() => {
          if (!signal.aborted && version === revision.current) setHeatmapFailed(true);
        })
        .finally(() => {
          reading = false;
        });
    };
    refresh();
    const supabase = getSupabaseClient();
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
    const fallback = setInterval(refresh, 15_000);
    return () => {
      revision.current += 1;
      controller.abort();
      clearInterval(fallback);
      if (supabase && channel) void supabase.removeChannel(channel);
    };
  }, [fixtureId, startsAt, active]);

  useEffect(() => {
    if (!selectedTeam || !active || cheering || !userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const heartbeat = setInterval(() => {
      if (!canCheer(startsAt, Date.now())) return;
      const version = revision.current;
      void goalApi
        .cheerForMatchTeam(fixtureId, { teamId: selectedTeam }, { signal })
        .then((next) => {
          if (signal.aborted || version !== revision.current) return;
          revision.current += 1;
          setHeatmap(next);
          setHeatmapFailed(false);
        })
        .catch(() => {
          if (signal.aborted || version !== revision.current) return;
          setSelectedTeam(null);
          setMessage("เชียร์ต่อเนื่องไม่สำเร็จ กรุณาเลือกทีมอีกครั้ง");
        });
    }, 4 * 60_000);
    return () => {
      controller.abort();
      clearInterval(heartbeat);
    };
  }, [fixtureId, active, cheering, selectedTeam, userId, startsAt]);

  async function toggleFollow() {
    if (!userId) return;
    if (failed) {
      setRetry((n) => n + 1);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = following
        ? await goalApi.unfollowMatch(fixtureId)
        : await goalApi.followMatch(fixtureId, {});
      setFollowing(result.active);
      if (!result.active || !result.follow?.notificationsEnabled) return;
    } catch {
      setMessage("อัปเดตการ Follow ไม่สำเร็จ");
      return;
    } finally {
      setBusy(false);
    }
    try {
      const push = await registerPushAfterFollow(userId);
      if (push === "delivery-unavailable")
        setMessage("ติดตามแมตช์แล้ว เซิร์ฟเวอร์ยังส่งการแจ้งเตือนมายังอุปกรณ์ไม่ได้");
      else if (push === "denied")
        setMessage("ติดตามแมตช์แล้ว กรุณาเปิดสิทธิ์การแจ้งเตือนบนอุปกรณ์");
      else if (push === "disabled") setMessage("ติดตามแมตช์แล้ว คุณปิดการแจ้งเตือนบนอุปกรณ์นี้ไว้");
      else if (push === "unsupported")
        setMessage("ติดตามแมตช์แล้ว แอปเวอร์ชันนี้ไม่รองรับการแจ้งเตือนแบบ Push");
    } catch {
      setMessage("Follow สำเร็จ แต่ลงทะเบียน Push notification ไม่สำเร็จ");
    }
  }

  async function cheer(teamId: number) {
    if (!active || !userId || cheering || !canCheer(startsAt, Date.now())) return;
    const version = ++revision.current;
    setCheering(true);
    setMessage(null);
    try {
      const next = await goalApi.cheerForMatchTeam(fixtureId, { teamId });
      if (version !== revision.current) return;
      revision.current += 1;
      setHeatmap(next);
      setHeatmapFailed(false);
      setSelectedTeam(teamId);
    } catch {
      if (version === revision.current) setMessage("ส่งแรงเชียร์ไม่สำเร็จ");
    } finally {
      setCheering(false);
    }
  }

  return (
    <View className="mt-4 rounded-[28px] border border-primary/30 bg-surface p-6">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="font-label text-xs tracking-[2px] text-primary">LIVE COMMUNITY</Text>
          <Text className="mt-1 font-headline-thai text-3xl text-foreground">Fan Heatmap</Text>
        </View>
        {userId ? (
          <Pressable
            className={
              following
                ? "rounded-full border border-primary px-4 py-2"
                : "rounded-full bg-primary px-4 py-2"
            }
            disabled={checking || busy}
            onPress={() => void toggleFollow()}
          >
            <Text className={following ? "font-label text-primary" : "font-label text-black"}>
              {checking || busy ? "…" : failed ? "ลองใหม่" : following ? "FOLLOWING ✓" : "FOLLOW"}
            </Text>
          </Pressable>
        ) : (
          <Link className="font-label text-sm text-primary" href="/auth">
            SIGN IN
          </Link>
        )}
      </View>
      <Text className="mt-2 font-body-thai text-sm text-muted">
        {!open
          ? "เปิดให้เชียร์ตั้งแต่ 24 ชั่วโมงก่อนแข่ง จนถึง 12 ชั่วโมงหลังเริ่มเกม"
          : heatmapFailed
            ? "Fan Heatmap ไม่พร้อมใช้งานชั่วคราว"
            : heatmap
              ? "ผู้เชียร์ใน 5 นาทีล่าสุด " + heatmap.totalSupporters + " คน · แสดงเฉพาะยอดรวม"
              : "กำลังโหลดแรงเชียร์…"}
      </Text>
      {userId && failed && (
        <Text className="mt-3 font-body-thai text-primary">ตรวจสอบสถานะติดตามไม่ได้</Text>
      )}
      <View className="mt-5 gap-3">
        {teams.map((team) => {
          const total = open ? heatmap?.teams.find((item) => item.teamId === team.id) : undefined;
          const selected = active && selectedTeam === team.id;
          return (
            <Pressable
              className="rounded-2xl border border-border bg-background p-4 disabled:opacity-60"
              accessibilityRole="button"
              accessibilityState={{ selected }}
              disabled={!active || !userId || cheering}
              key={team.id}
              onPress={() => void cheer(team.id)}
            >
              <View className="flex-row justify-between gap-3">
                <Text className="flex-1 font-body-thai text-foreground">
                  {team.name}
                  {selected ? " ✓" : ""}
                </Text>
                <Text className="font-headline text-2xl text-primary">
                  {total ? total.percentage + "%" : "–"}
                </Text>
              </View>
              <Text className="mt-1 font-label text-xs text-muted">
                {total?.supporters ?? "–"} SUPPORTERS
              </Text>
            </Pressable>
          );
        })}
      </View>
      {message && <Text className="mt-4 font-body-thai text-sm text-[#FF5D73]">{message}</Text>}
    </View>
  );
}
