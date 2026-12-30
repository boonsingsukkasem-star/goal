import { preferenceChanges } from "@goal-app/api-client";
import type {
  FavoritesResponse,
  MatchFollowsResponse,
  NotificationHistoryResponse,
  NotificationPreferences,
  PersonalizedFeedResponse,
  UpdateNotificationPreferencesDto,
} from "@goal-app/api-client";
import { Link, router, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { registerPushAfterFollow } from "@/lib/notifications/register";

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

export default function CommunityScreen() {
  const { loading, session } = useAuth();
  const focused = useIsFocused();
  useEffect(() => {
    if (focused && !loading && !session) router.replace("/auth?next=community");
  }, [focused, loading, session]);
  if (!session) return null;
  return <CommunityDashboard key={session.user.id} focused={focused} />;
}

function CommunityDashboard({ focused }: { focused: boolean }) {
  const [favorites, setFavorites] = useState<FavoritesResponse["data"]>([]);
  const [follows, setFollows] = useState<MatchFollowsResponse["data"]>([]);
  const [feed, setFeed] = useState<PersonalizedFeedResponse["data"]>([]);
  const [history, setHistory] = useState<NotificationHistoryResponse["data"]>([]);
  const [saved, setSaved] = useState<NotificationPreferences | null>(null);
  const [draft, setDraft] = useState<UpdateNotificationPreferencesDto>({});
  const saveVersion = useRef(0);
  const [busy, setBusy] = useState(false);

  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failures, setFailures] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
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
        setHistory(historyResult.value.data);
        setCursor(historyResult.value.nextCursor);
      } else errors.push("ประวัติ");
      setFailures(errors);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [focused, retry]);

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
      const input = {
        notificationsEnabled: follow.notificationsEnabled,
        liveAlertsDuringQuietHours: follow.liveAlertsDuringQuietHours,
        ...changes,
      };
      await goalApi.followMatch(follow.fixtureId, input);
      setFollows((current) =>
        current.map((row) => (row.fixtureId === follow.fixtureId ? { ...row, ...input } : row)),
      );
    }, false);
  }

  async function loadMoreHistory() {
    if (!cursor) return;
    const next = await goalApi.listMyNotifications({ cursor, limit: 10 });
    setHistory((previous) => [...previous, ...next.data]);
    setCursor(next.nextCursor);
  }

  async function registerForPush() {
    setBusy(true);
    try {
      const result = await registerPushAfterFollow();
      if (result === "registered") Alert.alert("เปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว");
      else if (result === "delivery-unavailable")
        Alert.alert(
          "ลงทะเบียนอุปกรณ์แล้ว",
          "เซิร์ฟเวอร์ยังส่งการแจ้งเตือนมายังอุปกรณ์ไม่ได้ ดูรายการแจ้งเตือนได้ในประวัติด้านล่าง",
        );
      else if (result === "denied")
        Alert.alert("ยังไม่ได้อนุญาตการแจ้งเตือน", "เปิดสิทธิ์ในการตั้งค่าของอุปกรณ์", [
          { text: "ยกเลิก", style: "cancel" },
          {
            text: "เปิดการตั้งค่า",
            onPress: () =>
              void Linking.openSettings().catch(() => Alert.alert("เปิดการตั้งค่าไม่ได้")),
          },
        ]);
    } catch {
      Alert.alert(
        "ลงทะเบียนอุปกรณ์ไม่ได้",
        "กรุณาตรวจสอบว่าใช้แอปเวอร์ชันที่รองรับการแจ้งเตือน แล้วลองอีกครั้ง",
      );
    } finally {
      setBusy(false);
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

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-12 pt-4">
        <Link className="font-label text-sm text-primary" href="/">
          ← GOAL
        </Link>
        <Text className="mt-6 font-label text-xs tracking-[2px] text-accent">GOAL FOR YOU</Text>
        <Text className="mt-1 font-headline-thai text-5xl text-foreground">
          Community &amp; alerts
        </Text>

        {failures.length > 0 && (
          <Pressable className="mt-4" onPress={() => setRetry((value) => value + 1)}>
            <Text className="font-body-thai text-primary">
              โหลด{failures.join(" · ")}ไม่ได้ · ลองใหม่
            </Text>
          </Pressable>
        )}
        {loading ? (
          <ActivityIndicator className="mt-8" color="#FFD700" />
        ) : (
          <>
            <View className="mt-6 rounded-[28px] border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">รายการโปรด</Text>
              <Text className="mt-2 font-body-thai text-sm text-muted">
                ค้นหาทีม นักเตะ หรือลีก แล้วกดดาวจากหน้าโปรไฟล์
              </Text>
              <Link asChild href="/explore">
                <Pressable className="mt-4 items-center rounded-full bg-primary px-5 py-3">
                  <Text className="font-label text-black">ไปที่ EXPLORE</Text>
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

            <View className="mt-4 rounded-[28px] border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">แมตช์ที่ Follow</Text>
              <View className="mt-4 gap-3">
                {follows.length === 0 && !failures.includes("แมตช์ที่ติดตาม") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    กด Follow ได้จากหน้า Match
                  </Text>
                ) : (
                  follows.map((follow) => (
                    <View className="gap-2 rounded-xl bg-background p-4" key={follow.fixtureId}>
                      <View className="flex-row items-center justify-between">
                        <Link className="min-w-0 flex-1 pr-3" href={`/match/${follow.fixtureId}`}>
                          <Text className="font-label text-xs text-accent">
                            {follow.fixture.league.name.toUpperCase()}
                          </Text>
                          <Text className="mt-1 font-body-thai text-foreground">
                            {follow.fixture.participants.map(({ team }) => team.name).join(" vs ")}
                          </Text>
                          <Text className="mt-1 font-headline text-lg text-primary">
                            {follow.fixture.homeScore ?? "–"} : {follow.fixture.awayScore ?? "–"}
                          </Text>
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

            <View className="mt-4 rounded-[28px] border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">Feed สำหรับคุณ</Text>
              <View className="mt-4 gap-3">
                {feed.length === 0 && !failures.includes("ฟีด") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    เพิ่มรายการโปรดหรือ Follow แมตช์เพื่อสร้าง Feed
                  </Text>
                ) : (
                  feed.map(({ fixture, reasons }) => (
                    <Link asChild href={`/match/${fixture.id}`} key={fixture.id}>
                      <Pressable className="rounded-2xl border border-border bg-background p-4">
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

            {preferences && (
              <View className="mt-4 rounded-[28px] border border-border bg-surface p-6">
                <Text className="font-headline-thai text-3xl text-foreground">การแจ้งเตือน</Text>
                {Platform.OS !== "web" && (
                  <Pressable
                    disabled={busy}
                    className="mt-3 py-2"
                    onPress={() => void registerForPush()}
                  >
                    <Text className="font-body-thai text-primary">
                      เปิดการแจ้งเตือนบนอุปกรณ์นี้
                    </Text>
                  </Pressable>
                )}
                <View className="mt-4 gap-3">
                  {toggles.map(([key, label]) => (
                    <View className="flex-row items-center justify-between gap-4" key={key}>
                      <Text className="flex-1 font-body-thai text-foreground">{label}</Text>
                      <Switch
                        accessibilityLabel={label}
                        disabled={busy}
                        onValueChange={(value) => editPreference(key, value)}
                        trackColor={{ false: "#343434", true: "#00A4AF" }}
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
                  className="mt-5 items-center rounded-full bg-accent px-5 py-3 disabled:opacity-50"
                  disabled={busy || !hasChanges}
                  onPress={() => void savePreferences()}
                >
                  <Text className="font-label text-black">SAVE PREFERENCES</Text>
                </Pressable>
              </View>
            )}

            <View className="mt-4 rounded-[28px] border border-border bg-surface p-6">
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
                        {item.status.toUpperCase()}
                      </Text>
                      {item.articleId ? (
                        <Link
                          className="mt-2 font-body-thai text-primary"
                          href={{ pathname: "/news", params: { articleId: item.articleId } }}
                        >
                          อ่านข่าว →
                        </Link>
                      ) : item.fixtureId ? (
                        <Link
                          className="mt-2 font-body-thai text-primary"
                          href={{
                            pathname: "/match/[fixtureId]",
                            params: { fixtureId: item.fixtureId },
                          }}
                        >
                          ดูการแข่งขัน →
                        </Link>
                      ) : null}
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
    </SafeAreaView>
  );
}
