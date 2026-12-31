import { semanticColors } from "@goal-app/design-tokens";
import {
  mergeNotificationHistory,
  notificationStatusLabels,
  preferenceChanges,
  watchNotificationHistory,
} from "@goal-app/api-client";
import * as Notifications from "expo-notifications";
import type {
  FavoritesResponse,
  MatchFollowsResponse,
  NotificationHistoryResponse,
  NotificationPreferences,
  PersonalizedFeedResponse,
  UpdateNotificationPreferencesDto,
} from "@goal-app/api-client";
import { Link, router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { ScoreShell } from "@/components/score-shell";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { useNotificationReads } from "@/lib/notifications/notification-lifecycle";
import { notificationDestination } from "@/lib/route-ids";
import { DevicePushSettings } from "@/components/device-push-settings";

const toggles: Array<[keyof NotificationPreferences, string]> = [
  ["goal", "ประตู"],
  ["redCard", "ใบแดง"],
  ["halftimeFulltime", "พักครึ่ง / จบเกม"],
  ["kickoffReminder", "เตือนก่อนเริ่มแข่ง"],
  ["lineup", "รายชื่อผู้เล่น"],
  ["substitution", "เปลี่ยนตัว"],
  ["yellowCard", "ใบเหลือง"],
  ["aiContext", "AI อธิบายบริบทเกม"],
  ["newsBreaking", "ข่าวด่วนฟุตบอล"],
  ["trendingNews", "ข่าวฟุตบอลมาแรง"],
  ["allowLiveDuringQuietHours", "รับแจ้งเตือนผลสดช่วงงดรบกวน"],
];

type History = NotificationHistoryResponse["data"];

function NotificationLink({ item, onOpen }: { item: History[number]; onOpen: () => void }) {
  const destination = notificationDestination(item);
  if (!destination) return null;
  const label =
    destination.pathname === "/news"
      ? "อ่านข่าว →"
      : "tab" in destination.params
        ? destination.params.tab === "lineups"
          ? "ดูรายชื่อผู้เล่น →"
          : "ดูบทวิเคราะห์ →"
        : "ดูการแข่งขัน →";
  return (
    <Link onPress={onOpen} className="mt-2 font-body-thai text-primary" href={destination}>
      {label}
    </Link>
  );
}

export default function CommunityScreen() {
  const { loading, session } = useAuth();
  const focused = useIsFocused();
  useEffect(() => {
    if (focused && !loading && !session) router.replace("/auth?next=community");
  }, [focused, loading, session]);
  if (!session) return null;
  return <CommunityDashboard key={session.user.id} userId={session.user.id} focused={focused} />;
}

function CommunityDashboard({ focused, userId }: { focused: boolean; userId: string }) {
  const [favorites, setFavorites] = useState<FavoritesResponse["data"]>([]);
  const [follows, setFollows] = useState<MatchFollowsResponse["data"]>([]);
  const [feed, setFeed] = useState<PersonalizedFeedResponse["data"]>([]);
  const [{ data: history, nextCursor: cursor }, setHistory] = useState<NotificationHistoryResponse>(
    { data: [], nextCursor: null },
  );
  const reads = useNotificationReads((id, readAt) => {
    setHistory((current) => ({
      ...current,
      data: current.data.map((row) => (row.id === id ? { ...row, readAt } : row)),
    }));
  });
  const pageRequest = useRef<AbortController | null>(null);
  const [saved, setSaved] = useState<NotificationPreferences | null>(null);
  const [draft, setDraft] = useState<UpdateNotificationPreferencesDto>({});
  const saveVersion = useRef(0);
  const [busy, setBusy] = useState(false);

  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failures, setFailures] = useState<string[]>([]);
  const preferences = saved && { ...saved, ...draft };
  const patch = saved ? preferenceChanges(saved, draft) : {};
  const hasChanges = Object.keys(patch).length > 0;

  function editPreference<K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K],
  ) {
    if (!saved) return;
    setDraft((current) => preferenceChanges(saved, { ...current, [key]: value }));
  }

  useEffect(() => {
    if (!focused) return;
    let active = true;
    const version = saveVersion.current;
    void Promise.allSettled([
      goalApi.listMyFavorites(),
      goalApi.listMyMatchFollows(),
      goalApi.getPersonalizedFootballFeed({ limit: 20 }),
      goalApi.getNotificationPreferences(),
      goalApi.listMyNotifications({ limit: 10 }),
    ]).then(([favoriteResult, followResult, feedResult, preferenceResult, historyResult]) => {
      if (!active) return;
      const errors = [];
      if (favoriteResult.status === "fulfilled") setFavorites(favoriteResult.value.data);
      else errors.push("รายการโปรด");
      if (followResult.status === "fulfilled") setFollows(followResult.value.data);
      else errors.push("แมตช์ที่ติดตาม");
      if (feedResult.status === "fulfilled") setFeed(feedResult.value.data);
      else errors.push("ฟีด");
      // A dashboard refresh can finish after a newer save has already succeeded.
      if (version === saveVersion.current) {
        if (preferenceResult.status === "fulfilled") {
          setSaved(preferenceResult.value);
          setDraft((current) => preferenceChanges(preferenceResult.value, current));
        } else errors.push("การตั้งค่า");
      }
      if (historyResult.status === "fulfilled") {
        setHistory((current) => mergeNotificationHistory(current, historyResult.value));
      } else errors.push("ประวัติ");
      setFailures(errors);
      setLoading(false);
    });
    return () => {
      active = false;
      pageRequest.current?.abort();
      pageRequest.current = null;
    };
  }, [focused, retry]);

  useEffect(() => {
    if (!focused || loading) return;
    const inbox = watchNotificationHistory(
      AppState.currentState !== "background" && AppState.currentState !== "inactive",
      (signal) => goalApi.listMyNotifications({ limit: 10 }, { signal }),
      (page) => {
        setHistory((current) => mergeNotificationHistory(current, page));
        setFailures((items) =>
          items.includes("ประวัติ") ? items.filter((name) => name !== "ประวัติ") : items,
        );
      },
      () => setFailures((items) => (items.includes("ประวัติ") ? items : [...items, "ประวัติ"])),
    );
    const state = AppState.addEventListener("change", (value) =>
      inbox.setActive(value === "active"),
    );
    const received =
      Platform.OS === "web"
        ? undefined
        : Notifications.addNotificationReceivedListener(() => void inbox.refresh());
    return () => {
      received?.remove();
      state.remove();
      inbox.stop();
    };
  }, [focused, loading]);

  async function perform(action: () => Promise<unknown>, reload = true) {
    setBusy(true);
    try {
      await action();
      if (reload) setRetry((value) => value + 1);
    } catch {
      Alert.alert("ทำรายการไม่สำเร็จ", "กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  function updateFollow(
    follow: MatchFollowsResponse["data"][number],
    changes: { notificationsEnabled?: boolean; liveAlertsDuringQuietHours?: boolean },
  ) {
    void perform(async () => {
      const { follow: savedFollow } = await goalApi.followMatch(follow.fixtureId, changes);
      if (!savedFollow) throw new Error("Missing follow");
      setFollows((current) =>
        current.map((row) =>
          row.fixtureId === savedFollow.fixtureId ? { ...row, ...savedFollow } : row,
        ),
      );
    }, false);
  }

  async function markRead(item: NotificationHistoryResponse["data"][number], explicit = false) {
    if (item.readAt) return;
    try {
      await reads.current(item.id);
    } catch {
      if (explicit) Alert.alert("บันทึกสถานะการอ่านไม่สำเร็จ", "กรุณาลองใหม่อีกครั้ง");
    }
  }

  async function loadMoreHistory() {
    if (!cursor || pageRequest.current) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    try {
      const next = await goalApi.listMyNotifications(
        { cursor, limit: 10 },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setHistory((current) => mergeNotificationHistory(current, next, cursor));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (pageRequest.current === controller) pageRequest.current = null;
    }
  }

  async function savePreferences() {
    if (!preferences || !hasChanges || busy) return;
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (
      (patch.quietHoursStart !== undefined && !validTime.test(patch.quietHoursStart)) ||
      (patch.quietHoursEnd !== undefined && !validTime.test(patch.quietHoursEnd))
    ) {
      Alert.alert("เวลาไม่ถูกต้อง", "กรอกเวลาแบบ 24 ชั่วโมง เช่น 22:30");
      return;
    }
    try {
      if (patch.timezone !== undefined) new Intl.DateTimeFormat("en", { timeZone: patch.timezone });
    } catch {
      Alert.alert("เขตเวลาไม่ถูกต้อง", "ระบุชื่อเขตเวลา เช่น Asia/Bangkok");
      return;
    }
    setBusy(true);
    try {
      const updated = await goalApi.updateNotificationPreferences(patch);
      saveVersion.current += 1;
      setSaved(updated);
      setDraft({});
      setFailures((current) => current.filter((section) => section !== "การตั้งค่า"));
      Alert.alert("บันทึกแล้ว", "การแจ้งเตือนใหม่จะใช้ค่าล่าสุดของคุณ");
    } catch {
      Alert.alert("บันทึกไม่ได้", "กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  const en = useLocalSearchParams<{ language?: string }>().language === "en";
  return (
    <ScoreShell active="/community" en={en}>
      <ScrollView contentContainerClassName="px-4 pb-10 pt-5">
        <Text className="font-label text-xs tracking-[2px] text-primary">GOAL FOR YOU</Text>
        <Text className="mt-2 font-headline text-4xl text-foreground">Community &amp; alerts</Text>
        {failures.length > 0 && (
          <Pressable className="mt-4" onPress={() => setRetry((value) => value + 1)}>
            <Text className="font-body-thai text-primary">
              โหลด{failures.join(" · ")}ไม่ได้ · ลองใหม่
            </Text>
          </Pressable>
        )}
        {loading ? (
          <ActivityIndicator className="mt-8" color={semanticColors.primary} />
        ) : (
          <>
            <View className="mt-6 rounded-lg border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">รายการโปรด</Text>
              <Text className="mt-2 font-body-thai text-sm text-muted">
                ค้นหาทีม นักเตะ หรือลีก แล้วกดดาวจากหน้าโปรไฟล์
              </Text>
              <Link asChild href="/explore">
                <Pressable className="mt-4 items-center bg-primary px-5 py-3">
                  <Text className="font-label text-primary-foreground">ไปที่ EXPLORE</Text>
                </Pressable>
              </Link>
              <View className="mt-4 flex-row flex-wrap gap-2">
                {favorites.length === 0 && !failures.includes("รายการโปรด") ? (
                  <Text className="font-body-thai text-sm text-muted">ยังไม่มีรายการโปรด</Text>
                ) : (
                  favorites.map((favorite) => (
                    <View
                      className="flex-row items-center overflow-hidden rounded-full border border-border"
                      key={`${favorite.entityType}-${favorite.entityId}`}
                    >
                      <Link
                        className="px-3 py-2 font-label text-sm text-foreground"
                        href={
                          favorite.entityType === "team"
                            ? { pathname: "/team/[teamId]", params: { teamId: favorite.entityId } }
                            : favorite.entityType === "player"
                              ? {
                                  pathname: "/player/[playerId]",
                                  params: { playerId: favorite.entityId },
                                }
                              : {
                                  pathname: "/league/[leagueId]",
                                  params: { leagueId: favorite.entityId },
                                }
                        }
                      >
                        {favorite.name}
                      </Link>
                      <Pressable
                        accessibilityLabel={`ลบ ${favorite.entityType} ${favorite.entityId} จากรายการโปรด`}
                        className="border-l border-border px-3 py-2"
                        disabled={busy}
                        onPress={() =>
                          void perform(() =>
                            goalApi.removeMyFavorite(favorite.entityType, favorite.entityId),
                          )
                        }
                      >
                        <Text className="font-label text-muted">×</Text>
                      </Pressable>
                    </View>
                  ))
                )}
              </View>
            </View>

            <View className="mt-4 rounded-lg border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">แมตช์ที่ Follow</Text>
              <View className="mt-4 gap-3">
                {follows.length === 0 && !failures.includes("แมตช์ที่ติดตาม") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    กด Follow ได้จากหน้า Match
                  </Text>
                ) : (
                  follows.map((follow) => (
                    <View className="gap-2 rounded-sm bg-background p-4" key={follow.fixtureId}>
                      <View className="flex-row items-center justify-between">
                        <Link asChild href={`/match/${follow.fixtureId}`}>
                          <Pressable className="min-w-0 flex-1 pr-3">
                            <Text className="font-label text-xs text-accent">
                              {follow.fixture.league.name.toUpperCase()}
                            </Text>
                            <Text className="mt-1 font-body-thai text-foreground">
                              {follow.fixture.participants
                                .map(({ team }) => team.name)
                                .join(" vs ")}
                            </Text>
                            <Text className="mt-1 font-headline text-lg text-primary">
                              {follow.fixture.homeScore ?? "–"} : {follow.fixture.awayScore ?? "–"}
                            </Text>
                          </Pressable>
                        </Link>
                        <Pressable
                          disabled={busy}
                          onPress={() =>
                            void perform(() => goalApi.unfollowMatch(follow.fixtureId))
                          }
                        >
                          <Text className="font-label text-muted">UNFOLLOW</Text>
                        </Pressable>
                      </View>
                      <View className="flex-row items-center justify-between">
                        <Text className="flex-1 font-body-thai text-muted">แจ้งเตือนแมตช์นี้</Text>
                        <Switch
                          accessibilityLabel={"แจ้งเตือนแมตช์ " + follow.fixtureId}
                          disabled={busy}
                          value={follow.notificationsEnabled}
                          onValueChange={(value) =>
                            updateFollow(follow, { notificationsEnabled: value })
                          }
                        />
                      </View>
                      {follow.notificationsEnabled && (
                        <View className="flex-row items-center justify-between">
                          <Text className="flex-1 font-body-thai text-muted">
                            แจ้งผลสดช่วงงดรบกวน
                          </Text>
                          <Switch
                            accessibilityLabel={"แจ้งผลสดช่วงงดรบกวน " + follow.fixtureId}
                            disabled={busy}
                            value={follow.liveAlertsDuringQuietHours}
                            onValueChange={(value) =>
                              updateFollow(follow, { liveAlertsDuringQuietHours: value })
                            }
                          />
                        </View>
                      )}
                    </View>
                  ))
                )}
              </View>
            </View>

            <View className="mt-4 rounded-lg border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">Feed สำหรับคุณ</Text>
              <View className="mt-4 gap-3">
                {feed.length === 0 && !failures.includes("ฟีด") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    เพิ่มรายการโปรดหรือ Follow แมตช์เพื่อสร้าง Feed
                  </Text>
                ) : (
                  feed.map(({ fixture, reasons }) => (
                    <Link asChild href={`/match/${fixture.id}`} key={fixture.id}>
                      <Pressable className="rounded-md border border-border bg-background p-4">
                        <Text className="font-label text-xs text-accent">
                          {fixture.league.name.toUpperCase()}
                        </Text>
                        <Text className="mt-2 font-body-thai text-foreground">
                          {fixture.participants.map(({ team }) => team.name).join(" vs ")}
                        </Text>
                        <Text className="mt-2 font-label text-xs text-muted">
                          {reasons.join(" · ")}
                        </Text>
                      </Pressable>
                    </Link>
                  ))
                )}
              </View>
            </View>

            {Platform.OS !== "web" && <DevicePushSettings userId={userId} />}
            {preferences && (
              <View className="mt-4 rounded-lg border border-border bg-surface p-6">
                <Text className="font-headline-thai text-3xl text-foreground">การแจ้งเตือน</Text>
                <View className="mt-4 gap-3">
                  {toggles.map(([key, label]) => (
                    <View className="flex-row items-center justify-between gap-4" key={key}>
                      <Text className="flex-1 font-body-thai text-foreground">{label}</Text>
                      <Switch
                        accessibilityLabel={label}
                        disabled={busy}
                        onValueChange={(value) => editPreference(key, value)}
                        trackColor={{ false: semanticColors.border, true: semanticColors.primary }}
                        value={Boolean(preferences[key])}
                      />
                    </View>
                  ))}
                  <View className="flex-row items-center justify-between gap-4 border-t border-border pt-3">
                    <View className="flex-1">
                      <Text className="font-body-thai text-foreground">Quiet hours</Text>
                      <Text className="font-label text-xs text-muted">
                        {preferences.quietHoursStart}–{preferences.quietHoursEnd} ·{" "}
                        {preferences.timezone}
                      </Text>
                    </View>
                    <Switch
                      accessibilityLabel="ช่วงงดรบกวน"
                      disabled={busy}
                      onValueChange={(value) => editPreference("quietHoursEnabled", value)}
                      value={preferences.quietHoursEnabled}
                    />
                  </View>
                  {preferences.quietHoursEnabled && (
                    <>
                      {(
                        [
                          ["quietHoursStart", "เริ่มงดรบกวน (เช่น 22:30)"],
                          ["quietHoursEnd", "สิ้นสุด (เช่น 07:30)"],
                          ["timezone", "เขตเวลา (เช่น Asia/Bangkok)"],
                        ] as const
                      ).map(([key, label]) => (
                        <View key={key}>
                          <Text className="font-body-thai text-sm text-muted">{label}</Text>
                          <TextInput
                            accessibilityLabel={label}
                            editable={!busy}
                            className="mt-1 rounded-lg border border-border p-3 text-foreground"
                            autoCapitalize="none"
                            autoCorrect={false}
                            maxLength={key === "timezone" ? 64 : 5}
                            value={preferences[key]}
                            onChangeText={(value) => editPreference(key, value)}
                          />
                        </View>
                      ))}
                    </>
                  )}
                </View>
                <Pressable
                  className="mt-5 items-center bg-primary px-5 py-3 disabled:opacity-50"
                  disabled={busy || !hasChanges}
                  onPress={() => void savePreferences()}
                >
                  <Text className="font-label text-primary-foreground">SAVE PREFERENCES</Text>
                </Pressable>
              </View>
            )}

            <View className="mt-4 rounded-lg border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">
                ประวัติการแจ้งเตือน
              </Text>
              <View className="mt-4 gap-4">
                {history.length === 0 && !failures.includes("ประวัติ") ? (
                  <Text className="font-body-thai text-sm text-muted">ยังไม่มีการแจ้งเตือน</Text>
                ) : (
                  history.map((item) => (
                    <View className="border-b border-border pb-3" key={item.id}>
                      <Text className="font-body-thai text-foreground">{item.title}</Text>
                      <Text className="mt-1 font-body-thai text-sm text-muted">{item.body}</Text>
                      <Text className="mt-1 font-label text-xs text-accent">
                        {new Date(item.createdAt).toLocaleString("th-TH")} ·{" "}
                        {notificationStatusLabels[item.status]}
                      </Text>
                      {item.readAt ? (
                        <Text className="mt-2 font-body-thai text-xs text-muted">อ่านแล้ว</Text>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          className="self-start py-3"
                          onPress={() => void markRead(item, true)}
                        >
                          <Text className="font-body-thai text-sm text-primary">
                            ทำเครื่องหมายว่าอ่านแล้ว
                          </Text>
                        </Pressable>
                      )}
                      <NotificationLink item={item} onOpen={() => void markRead(item)} />
                    </View>
                  ))
                )}
              </View>
              {cursor && (
                <Pressable
                  disabled={busy}
                  className="mt-5"
                  onPress={() => void perform(loadMoreHistory, false)}
                >
                  <Text className="font-body-thai text-primary">โหลดประวัติเพิ่มเติม</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </ScoreShell>
  );
}
