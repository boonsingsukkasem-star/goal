import { authHref } from "@/lib/football-links";
import {
  ApiRequestError,
  memberRead,
  memberRequest,
  type FanHeatmapResponse,
} from "@goal-app/api-client";
import { canCheer, nextCheerBoundary } from "@goal-app/config";
import { Link, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { registerPushAfterFollow } from "@/lib/notifications/register";

type Team = { id: number; name: string };

type Props = { en?: boolean; fixtureId: number; startsAt: string; teams: Team[] };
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

function FanPanel({
  en = false,
  fixtureId,
  teams,
  startsAt,
  userId,
}: Props & { userId: string | undefined }) {
  const followLabel = en ? "FOLLOW" : "ติดตาม";
  const followingLabel = en ? "FOLLOWING ✓" : "ติดตามแล้ว ✓";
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
  const [full, setFull] = useState(false);
  const [following, setFollowing] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const followVersion = useRef(0);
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
    setNotice(null);
    setFull(false);
    setFailed(false);
    const controller = new AbortController();
    void memberRead(controller.signal, async (signal) =>
      goalApi.listMyMatchFollows(await memberRequest(userId, getSupabaseClient(), signal)),
    )
      .then(({ data }) => {
        if (!controller.signal.aborted)
          setFollowing(data.some((follow) => follow.fixtureId === fixtureId));
      })
      .catch(() => !controller.signal.aborted && setFailed(true))
      .finally(() => !controller.signal.aborted && setChecking(false));
    return () => {
      controller.abort();
      followVersion.current++;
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
      void memberRequest(userId, getSupabaseClient(), signal)
        .then((options) => goalApi.cheerForMatchTeam(fixtureId, { teamId: selectedTeam }, options))
        .then((next) => {
          if (signal.aborted || version !== revision.current) return;
          revision.current += 1;
          setHeatmap(next);
          setHeatmapFailed(false);
        })
        .catch(() => {
          if (signal.aborted || version !== revision.current) return;
          setSelectedTeam(null);
          setMessage(
            en
              ? "Cheering paused. Choose your team again."
              : "เชียร์ต่อเนื่องไม่สำเร็จ กรุณาเลือกทีมอีกครั้ง",
          );
        });
    }, 4 * 60_000);
    return () => {
      controller.abort();
      clearInterval(heartbeat);
    };
  }, [en, fixtureId, active, cheering, selectedTeam, userId, startsAt]);

  async function toggleFollow() {
    if (!userId) return;
    setFull(false);
    if (failed) {
      setRetry((n) => n + 1);
      return;
    }
    const version = ++followVersion.current;
    setNotice(null);
    setBusy(true);
    setMessage(null);
    try {
      const options = await memberRequest(userId, getSupabaseClient());
      const result = following
        ? await goalApi.unfollowMatch(fixtureId, options)
        : await goalApi.followMatch(fixtureId, {}, options);
      if (version !== followVersion.current) return;
      setFollowing(result.active);
      if (!result.active || !result.follow?.notificationsEnabled) return;
    } catch (error) {
      if (version !== followVersion.current) return;
      if (error instanceof ApiRequestError && error.code === "MATCH_FOLLOWS_FULL") setFull(true);
      else setMessage(en ? "Could not update match following." : "อัปเดตการ Follow ไม่สำเร็จ");
      return;
    } finally {
      setBusy(false);
    }
    try {
      const push = await registerPushAfterFollow(userId);
      if (version !== followVersion.current) return;
      if (push === "inbox-only")
        setNotice(
          en
            ? "Following match. Open Community to see alerts in your inbox."
            : "ติดตามแมตช์แล้ว ดูการแจ้งเตือนได้ในชุมชน",
        );
      else if (push === "delivery-unavailable")
        setNotice(
          en
            ? "Following match. The server cannot send notifications yet."
            : "ติดตามแมตช์แล้ว เซิร์ฟเวอร์ยังส่งการแจ้งเตือนมายังอุปกรณ์ไม่ได้",
        );
      else if (push === "channel-blocked")
        setNotice(
          en
            ? "Following match. Turn on Match updates in Android notification settings."
            : "ติดตามแมตช์แล้ว เปิดช่อง Match updates ในการตั้งค่าการแจ้งเตือนของ Android เพื่อรับข้อความ",
        );
      else if (push === "denied" || push === "not-requested")
        setNotice(
          en
            ? "Following match. Allow notifications on your device."
            : "ติดตามแมตช์แล้ว กรุณาเปิดสิทธิ์การแจ้งเตือนบนอุปกรณ์",
        );
      else if (push === "disabled")
        setNotice(
          en
            ? "Following match. Notifications are disabled on this device."
            : "ติดตามแมตช์แล้ว คุณปิดการแจ้งเตือนบนอุปกรณ์นี้ไว้",
        );
      else if (push === "unsupported")
        setNotice(
          en
            ? "Following match. This build does not support push notifications."
            : "ติดตามแมตช์แล้ว แอปเวอร์ชันนี้ไม่รองรับการแจ้งเตือนแบบ Push",
        );
    } catch {
      if (version !== followVersion.current) return;
      setNotice(
        en
          ? "Following match. Push registration failed."
          : "Follow สำเร็จ แต่ลงทะเบียน Push notification ไม่สำเร็จ",
      );
    }
  }

  async function cheer(teamId: number) {
    if (!active || !userId || cheering || !canCheer(startsAt, Date.now())) return;
    const version = ++revision.current;
    setCheering(true);
    setMessage(null);
    try {
      const next = await goalApi.cheerForMatchTeam(
        fixtureId,
        { teamId },
        await memberRequest(userId, getSupabaseClient()),
      );
      if (version !== revision.current) return;
      revision.current += 1;
      setHeatmap(next);
      setHeatmapFailed(false);
      setSelectedTeam(teamId);
    } catch {
      if (version === revision.current)
        setMessage(en ? "Could not send your cheer." : "ส่งแรงเชียร์ไม่สำเร็จ");
    } finally {
      setCheering(false);
    }
  }

  return (
    <View className="mt-4 rounded-lg border border-primary/30 bg-surface p-6">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="font-label text-xs tracking-[2px] text-primary">LIVE COMMUNITY</Text>
          <Text className="mt-1 font-headline-thai text-3xl text-foreground">Fan Heatmap</Text>
        </View>
        {userId ? (
          <Pressable
            className={following ? "border border-primary px-4 py-2" : "bg-primary px-4 py-2"}
            accessibilityRole="button"
            accessibilityState={{ selected: following }}
            disabled={checking || busy}
            onPress={() => void toggleFollow()}
          >
            <Text
              className={`${en ? "font-label" : "font-body-thai"} ${following ? "text-primary" : "text-primary-foreground"}`}
            >
              {checking || busy
                ? "…"
                : failed
                  ? en
                    ? "Retry"
                    : "ลองใหม่"
                  : following
                    ? followingLabel
                    : followLabel}
            </Text>
          </Pressable>
        ) : (
          <Link
            className={
              en ? "font-label text-sm text-primary" : "font-body-thai text-sm text-primary"
            }
            href={authHref(en)}
          >
            {en ? "SIGN IN" : "เข้าสู่ระบบ"}
          </Link>
        )}
      </View>
      <Text className="mt-2 font-body-thai text-sm text-muted">
        {!open
          ? en
            ? "Cheering opens 24 hours before kickoff and closes 12 hours after kickoff."
            : "เปิดให้เชียร์ตั้งแต่ 24 ชั่วโมงก่อนแข่ง จนถึง 12 ชั่วโมงหลังเริ่มเกม"
          : heatmapFailed
            ? en
              ? "Fan Heatmap is temporarily unavailable."
              : "Fan Heatmap ไม่พร้อมใช้งานชั่วคราว"
            : heatmap
              ? en
                ? "Supporters in the last 5 minutes · " + heatmap.totalSupporters
                : "ผู้เชียร์ใน 5 นาทีล่าสุด " + heatmap.totalSupporters + " คน · แสดงเฉพาะยอดรวม"
              : en
                ? "Loading cheers…"
                : "กำลังโหลดแรงเชียร์…"}
      </Text>
      {userId && failed && (
        <Text className="mt-3 font-body-thai text-primary">
          {en ? "Could not check follow status." : "ตรวจสอบสถานะติดตามไม่ได้"}
        </Text>
      )}
      <View className="mt-5 gap-3">
        {teams.map((team) => {
          const total = open ? heatmap?.teams.find((item) => item.teamId === team.id) : undefined;
          const selected = active && selectedTeam === team.id;
          return (
            <Pressable
              className="rounded-md border border-border bg-background p-4 disabled:opacity-60"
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
              <Text
                className={
                  en
                    ? "mt-1 font-label text-xs text-muted"
                    : "mt-1 font-body-thai text-xs text-muted"
                }
              >
                {en
                  ? (total?.supporters ?? "–") + " SUPPORTERS"
                  : "ผู้เชียร์ " + (total?.supporters ?? "–") + " คน"}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {full && (
        <>
          <Text accessibilityLiveRegion="polite" className="mt-4 font-body-thai text-sm text-muted">
            {en
              ? "You follow 200 matches. Unfollow one before adding another."
              : "ติดตามครบ 200 แมตช์แล้ว เลิกติดตามแมตช์เดิมก่อนเพิ่มใหม่"}
          </Text>
          <Link
            className="py-3 font-body-thai text-sm text-primary"
            href={en ? "/community?language=en&section=follows" : "/community?section=follows"}
          >
            {en ? "Manage followed matches" : "จัดการแมตช์ที่ติดตาม"}
          </Link>
        </>
      )}
      {following && notice && (
        <>
          <Text
            accessibilityLiveRegion="polite"
            className="mt-4 font-body-thai text-sm text-foreground"
          >
            {notice}
          </Text>
          <Link
            className="py-3 font-body-thai text-sm text-primary"
            href={en ? "/community?language=en&section=inbox" : "/community?section=inbox"}
          >
            {en ? "Open inbox" : "เปิดกล่องแจ้งเตือน"}
          </Link>
        </>
      )}
      {message && <Text className="mt-4 font-body-thai text-sm text-destructive">{message}</Text>}
    </View>
  );
}
