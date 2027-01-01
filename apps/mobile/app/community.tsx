import { communityMatchInfo, favoriteLabel, leagueLabel } from "@goal-app/config";
import { colorTokens, semanticColors } from "@goal-app/design-tokens";
import {
  communityMatchName,
  communitySections,
  loadMemberSection,
  memberRead,
  memberRequest,
  MemberChangedError,
  confirmNotificationRead,
  feedAfterRemoval,
  feedReasonLabels,
  mergeNotificationHistory,
  notificationStatusLabels,
  preferenceChanges,
  watchNotificationHistory,
  watchCommunityScores,
  type ScoreSection,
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
import { useCallback, useEffect, useRef, useState } from "react";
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
import { leagueHref, matchHref, playerHref, teamHref } from "@/lib/football-links";
import { ScoreShell } from "@/components/score-shell";

import { goalApi } from "@/lib/api";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { useAuth } from "@/lib/auth/auth-context";
import { useNotificationReads } from "@/lib/notifications/notification-lifecycle";
import { communitySection, notificationDestination } from "@/lib/route-ids";
import { DevicePushSettings } from "@/components/device-push-settings";

const switchTheme = {
  trackColor: { false: semanticColors.surfaceElevated, true: semanticColors.primary },
  ios_backgroundColor: semanticColors.surfaceElevated,
  thumbColor: colorTokens.neutral[0],
} as const;

const toggles: Array<[keyof NotificationPreferences, string, string]> = [
  ["goal", "ประตู", "Goals"],
  ["redCard", "ใบแดง", "Red cards"],
  ["halftimeFulltime", "พักครึ่ง / จบเกม", "Half-time and full-time"],
  ["kickoffReminder", "เตือนก่อนเริ่มแข่ง", "Kickoff reminder"],
  ["lineup", "รายชื่อผู้เล่น", "Lineups"],
  ["substitution", "เปลี่ยนตัว", "Substitutions"],
  ["yellowCard", "ใบเหลือง", "Yellow cards"],
  ["aiContext", "AI อธิบายบริบทเกม", "AI match context"],
  ["newsBreaking", "ข่าวด่วนฟุตบอล", "Breaking football news"],
  ["trendingNews", "ข่าวฟุตบอลมาแรง", "Trending football news"],
  [
    "allowLiveDuringQuietHours",
    "รับแจ้งเตือนผลสดช่วงงดรบกวน",
    "Allow live alerts during quiet hours",
  ],
];

type History = NotificationHistoryResponse["data"];
const statusEn = {
  pending: "Pending",
  queued: "Queued",
  sending: "Sending",
  sent: "Sent to notification service",
  failed: "Delivery failed",
  suppressed: "In-app only",
} satisfies Record<History[number]["status"], string>;
const sections = {
  favorites: ["รายการโปรด", "favorites"],
  follows: ["แมตช์ที่ติดตาม", "followed matches"],
  feed: ["ฟีด", "feed"],
  preferences: ["การตั้งค่า", "preferences"],
  history: ["ประวัติ", "history"],
};
type Section = keyof typeof sections;

const notificationActions = {
  news: { en: "Read news →", th: "อ่านข่าว →" },
  lineups: { en: "View lineups →", th: "ดูรายชื่อผู้เล่น →" },
  analysis: { en: "View analysis →", th: "ดูบทวิเคราะห์ →" },
  match: { en: "View match →", th: "ดูการแข่งขัน →" },
};
const communityScoreClass = {
  live: "text-primary",
  confirmed: "text-foreground",
  saved: "text-muted",
};
function MatchInfo({
  fixture,
  en,
  offline,
}: {
  offline: boolean;
  fixture: PersonalizedFeedResponse["data"][number]["fixture"];
  en: boolean;
}) {
  const { status, score, scoreTone } = communityMatchInfo(fixture, en, offline);
  return (
    <>
      <Text className="font-label text-xs text-accent">
        {leagueLabel(fixture.league).toUpperCase()}
      </Text>
      <Text className="mt-1 font-body-thai text-foreground">{communityMatchName(fixture)}</Text>
      {score && (
        <Text className={`mt-1 font-headline text-lg ${communityScoreClass[scoreTone]}`}>
          {score}
        </Text>
      )}
      <Text className="mt-1 font-body-thai text-sm text-muted">{status}</Text>
    </>
  );
}

function NotificationLink({
  item,
  onOpen,
  en,
}: {
  item: History[number];
  onOpen: () => void;
  en: boolean;
}) {
  const destination = notificationDestination(item, en);
  if (!destination) return null;
  const action =
    destination.pathname === "/news"
      ? "news"
      : "tab" in destination.params
        ? destination.params.tab === "lineups"
          ? "lineups"
          : "analysis"
        : "match";
  const label = notificationActions[action][en ? "en" : "th"];
  return (
    <Link onPress={onOpen} className="mt-2 font-body-thai text-primary" href={destination}>
      {label}
    </Link>
  );
}

export default function CommunityScreen() {
  const params = useLocalSearchParams<{ language?: string; section?: string }>();
  const en = params.language === "en";
  const section = communitySection(params.section);
  const { loading, session } = useAuth();
  const focused = useIsFocused();
  useEffect(() => {
    if (focused && !loading && !session)
      router.replace({
        pathname: "/auth",
        params: { next: "community", ...(en && { language: "en" }), ...(section && { section }) },
      });
  }, [focused, loading, session, en, section]);
  if (!session) return null;
  return (
    <CommunityDashboard en={en} key={session.user.id} userId={session.user.id} focused={focused} />
  );
}

function CommunityDashboard({
  focused,
  userId,
  en,
}: {
  focused: boolean;
  userId: string;
  en: boolean;
}) {
  const ownerRequest = useCallback(
    (signal?: AbortSignal) => memberRequest(userId, getSupabaseClient(), signal),
    [userId],
  );
  const [favorites, setFavorites] = useState<FavoritesResponse["data"]>([]);
  const [follows, setFollows] = useState<MatchFollowsResponse["data"]>([]);
  const [feed, setFeed] = useState<PersonalizedFeedResponse["data"]>([]);
  const [{ data: history, nextCursor: cursor, unreadCount }, setHistory] =
    useState<NotificationHistoryResponse>({ data: [], nextCursor: null });
  const reads = useNotificationReads((id, readAt) => {
    setHistory((current) => confirmNotificationRead(current, id, readAt));
  });
  const scroll = useRef<ScrollView>(null);
  const inboxY = useRef(0);
  const { section } = useLocalSearchParams<{ section?: string }>();
  const openedSection = useRef<string | null>(null);
  function openSection(name: "inbox" | "follows", y: number) {
    if (name !== section || openedSection.current === section || !scroll.current) return;
    openedSection.current = section;
    scroll.current.scrollTo({ y, animated: false });
  }
  const pageRequest = useRef<AbortController | null>(null);
  const [saved, setSaved] = useState<NotificationPreferences | null>(null);
  const [draft, setDraft] = useState<UpdateNotificationPreferencesDto>({});
  const saveVersion = useRef(0);
  const followVersion = useRef(0);
  const removalVersion = useRef(0);
  const [busy, setBusy] = useState(false);

  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<readonly Section[]>(communitySections);
  const loading = pending.length === communitySections.length;
  const scoresReady = !pending.includes("feed") && !pending.includes("follows");
  const [inboxAttempt, reloadInbox] = useState(0);
  const [failures, setFailures] = useState<Section[]>([]);
  const [scoreFailures, setScoreFailures] = useState<Record<ScoreSection, boolean>>({
    feed: false,
    follows: false,
  });
  const scoreFailed = scoreFailures.feed || scoreFailures.follows;
  const settle = useCallback((key: Section, error: boolean) => {
    if (!error && (key === "feed" || key === "follows"))
      setScoreFailures((current) => (current[key] ? { ...current, [key]: false } : current));
    setPending((current) => (current.includes(key) ? current.filter((x) => x !== key) : current));
    setFailures((current) =>
      error ? [...current.filter((x) => x !== key), key] : current.filter((x) => x !== key),
    );
  }, []);
  const preferences = saved && { ...saved, ...draft };
  const patch = saved ? preferenceChanges(saved, draft) : {};
  const hasChanges = Object.keys(patch).length > 0;

  const refreshScores = useRef<(() => Promise<void>) | null>(null);
  const showScores = Boolean(favorites.length || follows.length || feed.length);
  useEffect(() => {
    if (!focused || !scoresReady || busy || !showScores) return;
    const visible = () =>
      AppState.currentState !== "background" && AppState.currentState !== "inactive";
    const scores = watchCommunityScores(
      visible(),
      goalApi,
      ownerRequest,
      setFollows,
      setFeed,
      (section, error) => {
        if (error) setScoreFailures((current) => ({ ...current, [section]: true }));
        else settle(section, false);
      },
    );
    refreshScores.current = scores.refresh;
    const listener = AppState.addEventListener("change", (state) =>
      scores.setActive(state === "active"),
    );
    return () => {
      refreshScores.current = null;
      listener.remove();
      scores.stop();
    };
  }, [focused, scoresReady, busy, showScores, retry, settle, ownerRequest]);

  function editPreference<K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K],
  ) {
    if (!saved) return;
    setDraft((current) => preferenceChanges(saved, { ...current, [key]: value }));
  }

  useEffect(() => {
    if (!focused) return;
    const controller = new AbortController();
    const { signal } = controller;
    const version = saveVersion.current;
    const removalsAtStart = removalVersion.current;
    const followsAtStart = followVersion.current;
    const current = () => removalsAtStart === removalVersion.current;
    void loadMemberSection(
      signal,
      "favorites",
      async (signal) => goalApi.listMyFavorites(await ownerRequest(signal)),
      (page) => setFavorites(page.data),
      settle,
      current,
    );
    void loadMemberSection(
      signal,
      "follows",
      async (signal) => goalApi.listMyMatchFollows(await ownerRequest(signal)),
      (page) => setFollows(page.data),
      settle,
      () => current() && followsAtStart === followVersion.current,
    );
    void loadMemberSection(
      signal,
      "feed",
      async (signal) =>
        goalApi.getPersonalizedFootballFeed({ limit: 20 }, await ownerRequest(signal)),
      (page) => setFeed(page.data),
      settle,
      current,
    );
    void loadMemberSection(
      signal,
      "preferences",
      async (signal) => goalApi.getNotificationPreferences(await ownerRequest(signal)),
      (value) => {
        setSaved(value);
        setDraft((edits) => preferenceChanges(value, edits));
      },
      settle,
      () => version === saveVersion.current,
    );
    return () => controller.abort();
  }, [focused, retry, settle, ownerRequest]);

  useEffect(() => {
    if (!focused) return;
    const controller = new AbortController();
    let refreshed = false;
    void loadMemberSection(
      controller.signal,
      "history",
      async (signal) => goalApi.listMyNotifications({ limit: 10 }, await ownerRequest(signal)),
      (page) => setHistory((current) => mergeNotificationHistory(current, page)),
      settle,
      () => !refreshed,
    );
    const inbox = watchNotificationHistory(
      AppState.currentState !== "background" && AppState.currentState !== "inactive",
      async (signal) => goalApi.listMyNotifications({ limit: 10 }, await ownerRequest(signal)),
      (page) => {
        refreshed = true;
        setHistory((current) => mergeNotificationHistory(current, page));
        settle("history", false);
      },
      () => settle("history", true),
    );
    const state = AppState.addEventListener("change", (value) =>
      inbox.setActive(value === "active"),
    );
    const received =
      Platform.OS === "web"
        ? undefined
        : Notifications.addNotificationReceivedListener(() => {
            void inbox.refresh();
            void refreshScores.current?.();
          });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
      received?.remove();
      state.remove();
      inbox.stop();
    };
  }, [focused, retry, inboxAttempt, settle, ownerRequest]);

  async function perform(action: () => Promise<unknown>, reload = true) {
    setBusy(true);
    try {
      await action();
      if (reload) {
        removalVersion.current += 1;
        setRetry((value) => value + 1);
      }
    } catch (error) {
      if (error instanceof MemberChangedError) {
        Alert.alert(
          en ? "Account changed" : "บัญชีที่ใช้งานเปลี่ยนไป",
          en
            ? "Reopen Community to check the signed-in account."
            : "เปิดหน้าชุมชนอีกครั้งเพื่อตรวจสอบบัญชี",
        );
        return;
      }
      Alert.alert(
        en ? "Action failed" : "ทำรายการไม่สำเร็จ",
        en ? "Please try again." : "กรุณาลองใหม่อีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  function updateFollow(
    follow: MatchFollowsResponse["data"][number],
    changes: { notificationsEnabled?: boolean; liveAlertsDuringQuietHours?: boolean },
  ) {
    void perform(async () => {
      const { follow: savedFollow } = await goalApi.followMatch(
        follow.fixtureId,
        changes,
        await ownerRequest(),
      );
      if (!savedFollow) throw new Error("Missing follow");
      followVersion.current += 1;
      settle("follows", false);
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
      if (explicit)
        Alert.alert(
          en ? "Could not mark as read" : "บันทึกสถานะการอ่านไม่สำเร็จ",
          en ? "Please try again." : "กรุณาลองใหม่อีกครั้ง",
        );
    }
  }

  async function loadMoreHistory() {
    if (!cursor || pageRequest.current) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    try {
      const next = await memberRead(controller.signal, async (signal) =>
        goalApi.listMyNotifications({ cursor, limit: 10 }, await ownerRequest(signal)),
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
      Alert.alert(
        en ? "Invalid time" : "เวลาไม่ถูกต้อง",
        en ? "Enter a 24-hour time such as 22:30." : "กรอกเวลาแบบ 24 ชั่วโมง เช่น 22:30",
      );
      return;
    }
    try {
      if (patch.timezone !== undefined) new Intl.DateTimeFormat("en", { timeZone: patch.timezone });
    } catch {
      Alert.alert(
        en ? "Invalid time zone" : "เขตเวลาไม่ถูกต้อง",
        en ? "Enter a time zone such as Asia/Bangkok." : "ระบุชื่อเขตเวลา เช่น Asia/Bangkok",
      );
      return;
    }
    setBusy(true);
    try {
      const updated = await goalApi.updateNotificationPreferences(patch, await ownerRequest());
      saveVersion.current += 1;
      setSaved(updated);
      setDraft({});
      settle("preferences", false);
      Alert.alert(
        en ? "Saved" : "บันทึกแล้ว",
        en
          ? "Your new settings will apply to future notifications."
          : "การแจ้งเตือนใหม่จะใช้ค่าล่าสุดของคุณ",
      );
    } catch (error) {
      if (error instanceof MemberChangedError) {
        Alert.alert(
          en ? "Account changed" : "บัญชีที่ใช้งานเปลี่ยนไป",
          en
            ? "Reopen Community to check the signed-in account."
            : "เปิดหน้าชุมชนอีกครั้งเพื่อตรวจสอบบัญชี",
        );
        return;
      }
      Alert.alert(
        en ? "Could not save preferences" : "บันทึกไม่ได้",
        en ? "Please try again." : "กรุณาลองใหม่อีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  const spinner = (
    <ActivityIndicator
      accessibilityLabel={en ? "Loading…" : "กำลังโหลด…"}
      color={semanticColors.primary}
    />
  );
  return (
    <ScoreShell active="/community" en={en}>
      <ScrollView ref={scroll} contentContainerClassName="px-4 pb-10 pt-5">
        <Text className="font-label text-xs tracking-[2px] text-primary">GOAL FOR YOU</Text>
        <Text
          className={
            en
              ? "mt-2 font-headline text-4xl text-foreground"
              : "mt-2 font-headline-thai text-3xl text-foreground"
          }
        >
          {en ? "Community & alerts" : "ชุมชนและการแจ้งเตือน"}
        </Text>
        {!loading && (
          <Pressable
            accessibilityRole="button"
            className="mt-4 min-h-12 flex-row flex-wrap items-center justify-between gap-2 border border-border bg-surface px-4 py-3"
            onPress={() => scroll.current?.scrollTo({ y: inboxY.current, animated: true })}
          >
            <Text className="font-headline-thai text-base text-foreground">
              {en ? "Open inbox" : "เปิดกล่องแจ้งเตือน"}
            </Text>
            {(unreadCount !== undefined
              ? unreadCount > 0
              : history.some((item) => !item.readAt)) && (
              <Text
                className="font-body-thai text-sm text-primary"
                accessibilityLiveRegion="polite"
              >
                {en ? "Unread" : "ยังไม่ได้อ่าน"}
                {unreadCount !== undefined && ` ${unreadCount}`}
              </Text>
            )}
          </Pressable>
        )}
        {scoreFailed && showScores && (
          <Text accessibilityLiveRegion="polite" className="mt-4 font-body-thai text-sm text-muted">
            {en
              ? "Score update failed. Showing saved data and retrying automatically."
              : "อัปเดตสกอร์ไม่ได้ กำลังแสดงข้อมูลที่บันทึกไว้และจะลองใหม่อัตโนมัติ"}
          </Text>
        )}
        {failures.length > 0 && (
          <Pressable className="mt-4" onPress={() => setRetry((value) => value + 1)}>
            <Text className="font-body-thai text-primary">
              {en
                ? "Could not load " +
                  failures.map((key) => sections[key][1]).join(" · ") +
                  " · Retry"
                : "โหลด" + failures.map((key) => sections[key][0]).join(" · ") + "ไม่ได้ · ลองใหม่"}
            </Text>
          </Pressable>
        )}
        {loading ? (
          <ActivityIndicator className="mt-8" color={semanticColors.primary} />
        ) : (
          <>
            <View className="mt-6 rounded-lg border border-border bg-surface p-6">
              <Text className="font-headline-thai text-3xl text-foreground">
                {en ? "Favorites" : "รายการโปรด"}
              </Text>
              <Text className="mt-2 font-body-thai text-sm text-muted">
                {en
                  ? "Find a team, player or league and tap the star on its profile."
                  : "ค้นหาทีม นักเตะ หรือลีก แล้วกดดาวจากหน้าโปรไฟล์"}
              </Text>
              <Link
                asChild
                href={en ? { pathname: "/explore", params: { language: "en" } } : "/explore"}
              >
                <Pressable className="mt-4 items-center bg-primary px-5 py-3">
                  <Text className="font-label text-primary-foreground">
                    {en ? "Open Explore" : "ไปที่ EXPLORE"}
                  </Text>
                </Pressable>
              </Link>
              <View className="mt-4 flex-row flex-wrap gap-2">
                {pending.includes("favorites") ? (
                  spinner
                ) : favorites.length === 0 && !failures.includes("favorites") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    {en ? "No favorites yet" : "ยังไม่มีรายการโปรด"}
                  </Text>
                ) : (
                  favorites.map((favorite) => {
                    const label = favoriteLabel(favorite, en);
                    return (
                      <View
                        className="max-w-full flex-row items-center overflow-hidden rounded-lg border border-border"
                        key={`${favorite.entityType}-${favorite.entityId}`}
                      >
                        {favorite.unavailable ? (
                          <Text className="shrink px-3 py-2 font-body-thai text-sm text-muted">
                            {label}
                          </Text>
                        ) : (
                          <Link
                            className="shrink px-3 py-2 font-body-thai text-sm text-foreground"
                            href={
                              favorite.entityType === "team"
                                ? teamHref(favorite.entityId, en)
                                : favorite.entityType === "player"
                                  ? playerHref(favorite.entityId, en)
                                  : leagueHref(favorite.entityId, en)
                            }
                          >
                            {label}
                          </Link>
                        )}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            en ? `Remove ${label} from favorites` : `ลบ ${label} จากรายการโปรด`
                          }
                          className="min-h-11 min-w-11 shrink-0 items-center justify-center self-stretch border-l border-border px-3 py-2"
                          disabled={busy}
                          onPress={() =>
                            void perform(async () => {
                              await goalApi.removeMyFavorite(
                                favorite.entityType,
                                favorite.entityId,
                                await ownerRequest(),
                              );
                              setFavorites((rows) =>
                                rows.filter(
                                  (row) =>
                                    row.entityType !== favorite.entityType ||
                                    row.entityId !== favorite.entityId,
                                ),
                              );
                              setFeed((rows) => feedAfterRemoval(rows, favorite, favorites));
                            })
                          }
                        >
                          <Text className="font-label text-muted">×</Text>
                        </Pressable>
                      </View>
                    );
                  })
                )}
              </View>
            </View>

            <View
              className="mt-4 rounded-lg border border-border bg-surface p-6"
              onLayout={(event) => openSection("follows", event.nativeEvent.layout.y)}
            >
              <Text className="font-headline-thai text-3xl text-foreground">
                {en ? "Followed matches" : "แมตช์ที่ติดตาม"}
              </Text>
              <View className="mt-4 gap-3">
                {pending.includes("follows") ? (
                  spinner
                ) : follows.length === 0 && !failures.includes("follows") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    {en
                      ? "Open a match and tap Follow to see it here."
                      : "เปิดหน้าแมตช์แล้วกดติดตามเพื่อดูรายการที่นี่"}
                  </Text>
                ) : (
                  follows.map((follow) => (
                    <View className="gap-2 rounded-sm bg-background p-4" key={follow.fixtureId}>
                      <View className="flex-row items-center justify-between">
                        <Link asChild href={matchHref(follow.fixtureId, en)}>
                          <Pressable className="min-w-0 flex-1 pr-3">
                            <MatchInfo
                              offline={failures.includes("follows") || scoreFailures.follows}
                              fixture={follow.fixture}
                              en={en}
                            />
                          </Pressable>
                        </Link>
                        <Pressable
                          accessibilityRole="button"
                          className="min-h-11 justify-center px-2"
                          disabled={busy}
                          onPress={() =>
                            void perform(async () => {
                              await goalApi.unfollowMatch(follow.fixtureId, await ownerRequest());
                              setFollows((rows) =>
                                rows.filter((row) => row.fixtureId !== follow.fixtureId),
                              );
                              setFeed((rows) => feedAfterRemoval(rows, follow));
                            })
                          }
                        >
                          <Text
                            className={en ? "font-label text-muted" : "font-body-thai text-muted"}
                          >
                            {en ? "UNFOLLOW" : "เลิกติดตาม"}
                          </Text>
                        </Pressable>
                      </View>
                      <View className="flex-row items-center justify-between">
                        <Text className="flex-1 font-body-thai text-muted">
                          {en ? "Match alerts" : "แจ้งเตือนแมตช์นี้"}
                        </Text>
                        <Switch
                          {...switchTheme}
                          accessibilityLabel={
                            (en ? "Match alerts " : "แจ้งเตือนแมตช์ ") + follow.fixtureId
                          }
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
                            {en ? "Live alerts during quiet hours" : "แจ้งผลสดช่วงงดรบกวน"}
                          </Text>
                          <Switch
                            {...switchTheme}
                            accessibilityLabel={
                              (en ? "Live alerts during quiet hours " : "แจ้งผลสดช่วงงดรบกวน ") +
                              follow.fixtureId
                            }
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
              <Text className="font-headline-thai text-3xl text-foreground">
                {en ? "Your feed" : "ฟีดสำหรับคุณ"}
              </Text>
              <View className="mt-4 gap-3">
                {pending.includes("feed") ? (
                  spinner
                ) : feed.length === 0 && !failures.includes("feed") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    {favorites.length || follows.length
                      ? en
                        ? "No matching fixtures in this period."
                        : "ยังไม่มีแมตช์ที่ตรงกับรายการของคุณในช่วงนี้"
                      : en
                        ? "Add favorites or follow a match to build your feed."
                        : "เพิ่มรายการโปรดหรือติดตามแมตช์เพื่อดูฟีดของคุณ"}
                  </Text>
                ) : (
                  feed.map(({ fixture, reasons }) => (
                    <Link asChild href={matchHref(fixture.id, en)} key={fixture.id}>
                      <Pressable className="rounded-md border border-border bg-background p-4">
                        <MatchInfo
                          offline={failures.includes("feed") || scoreFailures.feed}
                          fixture={fixture}
                          en={en}
                        />
                        <Text
                          className={
                            en
                              ? "mt-2 font-label text-xs text-muted"
                              : "mt-2 font-body-thai text-xs text-muted"
                          }
                        >
                          {reasons
                            .map((reason) => feedReasonLabels[reason][en ? "en" : "th"])
                            .join(" · ")}
                        </Text>
                      </Pressable>
                    </Link>
                  ))
                )}
              </View>
            </View>

            {Platform.OS !== "web" && <DevicePushSettings en={en} userId={userId} />}
            {pending.includes("preferences") && spinner}
            {preferences && (
              <View className="mt-4 rounded-lg border border-border bg-surface p-6">
                <Text className="font-headline-thai text-3xl text-foreground">
                  {en ? "Notifications" : "การแจ้งเตือน"}
                </Text>
                <View className="mt-4 gap-3">
                  {toggles.map(([key, th, english]) => (
                    <View className="flex-row items-center justify-between gap-4" key={key}>
                      <Text className="flex-1 font-body-thai text-foreground">
                        {en ? english : th}
                      </Text>
                      <Switch
                        {...switchTheme}
                        accessibilityLabel={en ? english : th}
                        disabled={busy}
                        onValueChange={(value) => editPreference(key, value)}
                        value={Boolean(preferences[key])}
                      />
                    </View>
                  ))}
                  <View className="flex-row items-center justify-between gap-4 border-t border-border pt-3">
                    <View className="flex-1">
                      <Text className="font-body-thai text-foreground">
                        {en ? "Quiet hours" : "ช่วงงดรบกวน"}
                      </Text>
                      <Text className="font-label text-xs text-muted">
                        {preferences.quietHoursStart}–{preferences.quietHoursEnd} ·{" "}
                        {preferences.timezone}
                      </Text>
                    </View>
                    <Switch
                      {...switchTheme}
                      accessibilityLabel={en ? "Quiet hours" : "ช่วงงดรบกวน"}
                      disabled={busy}
                      onValueChange={(value) => editPreference("quietHoursEnabled", value)}
                      value={preferences.quietHoursEnabled}
                    />
                  </View>
                  {(preferences.quietHoursEnabled ||
                    draft.quietHoursStart !== undefined ||
                    draft.quietHoursEnd !== undefined ||
                    draft.timezone !== undefined) && (
                    <>
                      {(
                        [
                          [
                            "quietHoursStart",
                            en ? "Start (e.g. 22:30)" : "เริ่มงดรบกวน (เช่น 22:30)",
                          ],
                          ["quietHoursEnd", en ? "End (e.g. 07:30)" : "สิ้นสุด (เช่น 07:30)"],
                          [
                            "timezone",
                            en ? "Time zone (e.g. Asia/Bangkok)" : "เขตเวลา (เช่น Asia/Bangkok)",
                          ],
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
                  accessibilityRole="button"
                  disabled={busy || !hasChanges}
                  onPress={() => void savePreferences()}
                >
                  <Text
                    className={
                      en
                        ? "font-label text-primary-foreground"
                        : "font-headline-thai text-primary-foreground"
                    }
                  >
                    {en ? "SAVE PREFERENCES" : "บันทึกการตั้งค่า"}
                  </Text>
                </Pressable>
              </View>
            )}

            <View
              className="mt-4 rounded-lg border border-border bg-surface p-6"
              onLayout={(event) => {
                inboxY.current = event.nativeEvent.layout.y;
                openSection("inbox", inboxY.current);
              }}
            >
              <Text className="font-headline-thai text-3xl text-foreground">
                {en ? "Notification history" : "ประวัติการแจ้งเตือน"}
              </Text>
              <View className="mt-4 gap-4">
                {failures.includes("history") && (
                  <Pressable
                    accessibilityRole="button"
                    className="min-h-12 justify-center"
                    onPress={() => reloadInbox((value) => value + 1)}
                  >
                    <Text className="font-body-thai text-primary">
                      {en
                        ? "Could not load inbox. Try again"
                        : "โหลดกล่องแจ้งเตือนไม่ได้ ลองอีกครั้ง"}
                    </Text>
                  </Pressable>
                )}
                {pending.includes("history") ? (
                  spinner
                ) : history.length === 0 && !failures.includes("history") ? (
                  <Text className="font-body-thai text-sm text-muted">
                    {en ? "No notifications yet" : "ยังไม่มีการแจ้งเตือน"}
                  </Text>
                ) : (
                  history.map((item) => (
                    <View className="border-b border-border pb-3" key={item.id}>
                      <Text className="font-body-thai text-foreground">{item.title}</Text>
                      <Text className="mt-1 font-body-thai text-sm text-muted">{item.body}</Text>
                      <Text
                        className={
                          en
                            ? "mt-1 font-label text-xs text-accent"
                            : "mt-1 font-body-thai text-xs text-accent"
                        }
                      >
                        {new Date(item.createdAt).toLocaleString(en ? "en-GB" : "th-TH")} ·{" "}
                        {en ? statusEn[item.status] : notificationStatusLabels[item.status]}
                      </Text>
                      {item.readAt ? (
                        <Text className="mt-2 font-body-thai text-xs text-muted">
                          {en ? "Read" : "อ่านแล้ว"}
                        </Text>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          className="self-start py-3"
                          onPress={() => void markRead(item, true)}
                        >
                          <Text className="font-body-thai text-sm text-primary">
                            {en ? "Mark as read" : "ทำเครื่องหมายว่าอ่านแล้ว"}
                          </Text>
                        </Pressable>
                      )}
                      <NotificationLink en={en} item={item} onOpen={() => void markRead(item)} />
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
                  <Text className="font-body-thai text-primary">
                    {en ? "Load more notifications" : "โหลดประวัติเพิ่มเติม"}
                  </Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </ScoreShell>
  );
}
