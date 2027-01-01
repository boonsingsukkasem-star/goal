"use client";

import {
  communityMatchName,
  communitySections,
  loadMemberSection,
  memberRead,
  memberRequest,
  MemberChangedError,
  type CommunitySection,
  confirmNotificationRead,
  feedAfterRemoval,
  feedReasonLabels,
  followMatch,
  getNotificationPreferences,
  getPersonalizedFootballFeed,
  listMyFavorites,
  listMyMatchFollows,
  listMyNotifications,
  markMyNotificationRead,
  mergeNotificationHistory,
  notificationStatusLabels,
  englishNotificationStatusLabels,
  notificationPreferenceLabels,
  watchNotificationHistory,
  watchCommunityScores,
  type ScoreSection,
  preferenceChanges,
  removeMyFavorite,
  unfollowMatch,
  updateNotificationPreferences,
  type FavoritesResponse,
  type MatchFollowsResponse,
  type NotificationHistoryResponse,
  type NotificationPreferences,
  type PersonalizedFeedResponse,
  type UpdateNotificationPreferencesDto,
} from "@goal-app/api-client";
import { communityMatchInfo, leagueLabel, favoriteLabel } from "@goal-app/config";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { footballHref } from "@/lib/football-links";
import { matchAiHref, matchAlertHref } from "@/app/match/match-ai-link";
import { newsHref, storyHref } from "@/components/news/news-links";
import { FavoriteChip } from "@/components/community/favorite-chip";
import { communityScoreClass, FollowedMatchRow } from "@/components/community/followed-match-row";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useCommunityUser } from "@/components/community/use-community-user";

function Loading({ en }: { en: boolean }) {
  return (
    <div className="mt-10 flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Spinner /> {en ? "Loading your dashboard…" : "กำลังโหลดข้อมูลของคุณ…"}
    </div>
  );
}

function watchSection(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
function communitySection() {
  const section = window.location.hash.slice(1);
  return section === "followed-matches" || section === "notification-history" ? section : "";
}

function useCommunityDestination(en: boolean) {
  const section = useSyncExternalStore(watchSection, communitySection, () => "");
  return "/community" + (en ? "?language=en" : "") + (section ? "#" + section : "");
}

export function CommunityView() {
  const languages = useSearchParams().getAll("language");
  const en = languages.length === 1 && languages[0] === "en";
  return (
    <main
      lang={en ? "en" : "th"}
      className="mx-auto min-h-screen w-full max-w-6xl px-5 py-6 sm:px-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="font-label text-xs tracking-[0.2em] text-accent uppercase">Goal for you</p>
          <h1 className="mt-1 font-headline text-5xl font-bold">Community &amp; alerts</h1>
        </div>
        <div className="flex items-center gap-5 font-label text-sm text-primary">
          <CommunityLanguageLink en={en} />
          <Link href="/fixtures">{en ? "View fixtures →" : "ดูโปรแกรมการแข่งขัน →"}</Link>
        </div>
      </header>
      <CommunityDashboard en={en} />
    </main>
  );
}

function CommunityLanguageLink({ en }: { en: boolean }) {
  const destination = useCommunityDestination(!en);
  return (
    <a
      href={destination}
      hrefLang={en ? "th" : "en"}
      lang={en ? "th" : "en"}
      onClick={(event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.defaultPrevented
        )
          return;
        // Update only the URL. Reusing a prefetched route can append the section twice.
        event.preventDefault();
        window.history.pushState(null, "", destination);
      }}
    >
      {en ? "ภาษาไทย" : "English"}
    </a>
  );
}

export function CommunityDashboard({ en = false }: { en?: boolean }) {
  const userId = useCommunityUser();
  if (userId === undefined) return <Loading en={en} />;
  if (userId) return <PersonalDashboard key={userId} userId={userId} en={en} />;
  return <GuestDashboard en={en} />;
}

function GuestDashboard({ en }: { en: boolean }) {
  const destination = useCommunityDestination(en);
  return (
    <section className="mt-8 rounded-[2rem] border border-primary/30 bg-surface p-8 text-center">
      <h2 className="font-headline text-4xl font-bold">
        {en ? "Follow your football" : "สร้างหน้าฟุตบอลที่เป็นของคุณ"}
      </h2>
      <p className="mx-auto mt-3 max-w-xl text-foreground-warm">
        {en
          ? "Sign in to follow teams, players, leagues and matches and choose which alerts you receive."
          : "เข้าสู่ระบบเพื่อติดตามทีม นักเตะ ลีก และแมตช์ พร้อมควบคุมการแจ้งเตือนทุกประเภท"}
      </p>
      <Button asChild className="mt-6">
        <Link href={"/login?next=" + encodeURIComponent(destination)}>
          {en ? "Sign in" : "เข้าสู่ระบบ"}
        </Link>
      </Button>
    </section>
  );
}

type Copy = { th: string; en: string };
const sectionLabels: Record<CommunitySection, Copy> = {
  favorites: { th: "รายการโปรด", en: "favorites" },
  follows: { th: "แมตช์ที่ติดตาม", en: "followed matches" },
  feed: { th: "Feed", en: "feed" },
  preferences: { th: "การตั้งค่าแจ้งเตือน", en: "notification settings" },
  history: { th: "ประวัติการแจ้งเตือน", en: "notification history" },
};
const readFailure = {
  th: "บันทึกสถานะการอ่านไม่สำเร็จ",
  en: "Could not mark this notification as read.",
};
function PersonalDashboard({ userId, en }: { userId: string; en: boolean }) {
  const language = en ? "en" : "th";
  const ownerRequest = useCallback(
    (signal?: AbortSignal) => memberRequest(userId, createSupabaseBrowserClient(), signal),
    [userId],
  );
  const [favorites, setFavorites] = useState<FavoritesResponse["data"]>([]);
  const [follows, setFollows] = useState<MatchFollowsResponse["data"]>([]);
  const [feed, setFeed] = useState<PersonalizedFeedResponse["data"]>([]);
  const [history, setHistory] = useState<NotificationHistoryResponse>({
    data: [],
    nextCursor: null,
  });
  const [savedPreferences, setSavedPreferences] = useState<NotificationPreferences | null>(null);
  const [edits, setEdits] = useState<UpdateNotificationPreferencesDto>({});
  const preferences = savedPreferences && { ...savedPreferences, ...edits };
  const changes = savedPreferences ? preferenceChanges(savedPreferences, edits) : {};
  const hasChanges = Object.keys(changes).length > 0;
  const [pending, setPending] = useState<readonly CommunitySection[]>(communitySections);
  const loaded = pending.length < communitySections.length;
  const [attempt, reload] = useState(0);
  const [inboxAttempt, reloadInbox] = useState(0);
  const saveVersion = useRef(0);
  const followVersion = useRef(0);
  const pageRequest = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<CommunitySection[]>([]);
  const [message, setMessage] = useState<{ text: Copy; error?: boolean } | null>(null);

  const [scoreFailures, setScoreFailures] = useState<Record<ScoreSection, boolean>>({
    feed: false,
    follows: false,
  });
  const scoreFailed = scoreFailures.feed || scoreFailures.follows;
  const settle = useCallback((key: CommunitySection, error: boolean) => {
    if (!error && (key === "feed" || key === "follows"))
      setScoreFailures((current) => (current[key] ? { ...current, [key]: false } : current));
    setPending((current) => (current.includes(key) ? current.filter((x) => x !== key) : current));
    setFailed((current) =>
      error ? [...current.filter((x) => x !== key), key] : current.filter((x) => x !== key),
    );
  }, []);
  const scoresReady = !pending.includes("follows") && !pending.includes("feed");
  const showScores = Boolean(favorites.length || follows.length || feed.length);
  useEffect(() => {
    if (!scoresReady || busy || !showScores) return;
    const visible = () => document.visibilityState !== "hidden";
    const scores = watchCommunityScores(
      visible(),
      { listMyMatchFollows, getPersonalizedFootballFeed },
      ownerRequest,
      setFollows,
      setFeed,
      (section, error) => {
        if (error) setScoreFailures((current) => ({ ...current, [section]: true }));
        else settle(section, false);
      },
    );
    const change = () => scores.setActive(visible());
    document.addEventListener("visibilitychange", change);
    return () => {
      document.removeEventListener("visibilitychange", change);
      scores.stop();
    };
  }, [scoresReady, busy, showScores, attempt, settle, ownerRequest]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const version = saveVersion.current;
    const followsAtStart = followVersion.current;
    void loadMemberSection(
      signal,
      "favorites",
      async (signal) => listMyFavorites(await ownerRequest(signal)),
      (page) => setFavorites(page.data),
      settle,
    );
    void loadMemberSection(
      signal,
      "follows",
      async (signal) => listMyMatchFollows(await ownerRequest(signal)),
      (page) => setFollows(page.data),
      settle,
      () => followVersion.current === followsAtStart,
    );
    void loadMemberSection(
      signal,
      "feed",
      async (signal) => getPersonalizedFootballFeed({ limit: 20 }, await ownerRequest(signal)),
      (page) => setFeed(page.data),
      settle,
    );
    void loadMemberSection(
      signal,
      "preferences",
      async (signal) => getNotificationPreferences(await ownerRequest(signal)),
      (value) => {
        setSavedPreferences(value);
        setEdits((current) => preferenceChanges(value, current));
      },
      settle,
      () => saveVersion.current === version,
    );
    return () => controller.abort();
  }, [attempt, settle, ownerRequest]);

  useEffect(() => {
    if (!loaded) return;
    const section = communitySection();
    if (section) document.getElementById(section)?.focus();
  }, [loaded]);

  useEffect(() => {
    const controller = new AbortController();
    let refreshed = false;
    void loadMemberSection(
      controller.signal,
      "history",
      async (signal) => listMyNotifications({ limit: 10 }, await ownerRequest(signal)),
      (page) => setHistory((current) => mergeNotificationHistory(current, page)),
      settle,
      () => !refreshed,
    );
    const visible = () => document.visibilityState !== "hidden";
    const inbox = watchNotificationHistory(
      visible(),
      async (signal) => listMyNotifications({ limit: 10 }, await ownerRequest(signal)),
      (page) => {
        refreshed = true;
        setHistory((current) => mergeNotificationHistory(current, page));
        settle("history", false);
      },
      () => settle("history", true),
    );
    const change = () => inbox.setActive(visible());
    document.addEventListener("visibilitychange", change);
    return () => {
      document.removeEventListener("visibilitychange", change);
      controller.abort();
      pageRequest.current?.abort();
      inbox.stop();
    };
  }, [attempt, inboxAttempt, settle, ownerRequest]);

  async function run(action: () => Promise<void>, failure: Copy) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({
        text:
          error instanceof MemberChangedError
            ? {
                th: "บัญชีที่ใช้งานเปลี่ยนไป กรุณาโหลดหน้าใหม่",
                en: "Your account has changed. Reload this page.",
              }
            : failure,
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  function updateFollow(
    follow: MatchFollowsResponse["data"][number],
    options: { notificationsEnabled?: boolean; liveAlertsDuringQuietHours?: boolean },
  ) {
    return run(
      async () => {
        const { follow: saved } = await followMatch(
          follow.fixtureId,
          options,
          await ownerRequest(),
        );
        if (!saved) throw new Error("Missing follow");
        followVersion.current++;
        settle("follows", false);
        setFollows((rows) =>
          rows.map((row) => (row.fixtureId === saved.fixtureId ? { ...row, ...saved } : row)),
        );
      },
      { th: "บันทึกการแจ้งเตือนของแมตช์ไม่สำเร็จ", en: "Could not save match alerts." },
    );
  }

  function editPreference<Key extends keyof NotificationPreferences>(
    key: Key,
    value: NotificationPreferences[Key],
  ) {
    setMessage(null);
    setEdits((current) => {
      const next = { ...current, [key]: value };
      if ((key === "timezone" ? String(value).trim() : value) === savedPreferences?.[key]) {
        delete next[key];
      }
      return next;
    });
  }

  async function savePreferences() {
    if (!preferences || !hasChanges) return;
    try {
      new Intl.DateTimeFormat("th-TH", { timeZone: preferences.timezone.trim() });
    } catch {
      setMessage({
        text: {
          th: "กรุณาระบุเขตเวลาให้ถูกต้อง เช่น Asia/Bangkok",
          en: "Enter a valid time zone, such as Asia/Bangkok.",
        },
        error: true,
      });
      return;
    }
    await run(
      async () => {
        setSavedPreferences(await updateNotificationPreferences(changes, await ownerRequest()));
        saveVersion.current++;
        settle("preferences", false);
        setEdits({});
        setMessage({ text: { th: "บันทึกการแจ้งเตือนแล้ว", en: "Notification settings saved" } });
      },
      { th: "บันทึกการแจ้งเตือนไม่สำเร็จ", en: "Could not save notification settings." },
    );
  }

  async function markRead(item: NotificationHistoryResponse["data"][number]) {
    if (item.readAt) return;
    try {
      const saved = await markMyNotificationRead(item.id, await ownerRequest());
      setHistory((current) => confirmNotificationRead(current, saved.id, saved.readAt));
      setMessage((current) => (current?.text === readFailure ? null : current));
    } catch {
      setMessage({ text: readFailure, error: true });
    }
  }

  function loadMore() {
    const cursor = history.nextCursor;
    if (!cursor) return;
    return run(
      async () => {
        const controller = new AbortController();
        pageRequest.current = controller;
        try {
          const page = await memberRead(controller.signal, async (signal) =>
            listMyNotifications({ limit: 10, cursor }, await ownerRequest(signal)),
          );
          if (!controller.signal.aborted)
            setHistory((current) => mergeNotificationHistory(current, page, cursor));
        } catch (error) {
          if (!controller.signal.aborted) throw error;
        } finally {
          if (pageRequest.current === controller) pageRequest.current = null;
        }
      },
      { th: "โหลดประวัติการแจ้งเตือนเพิ่มเติมไม่สำเร็จ", en: "Could not load more notifications." },
    );
  }

  if (!loaded) return <Loading en={en} />;
  return (
    <div className="mt-8 grid gap-5 lg:grid-cols-2">
      <a
        className="flex min-h-12 items-center justify-between gap-2 border border-border bg-card px-4 py-3 font-semibold hover:border-primary focus-visible:outline-primary lg:col-span-2"
        href="#notification-history"
      >
        {en ? "Open inbox" : "เปิดกล่องแจ้งเตือน"}
        {(history.unreadCount !== undefined
          ? history.unreadCount > 0
          : history.data.some((item) => !item.readAt)) && (
          <span className="text-sm text-primary" aria-live="polite">
            {en ? "Unread" : "ยังไม่ได้อ่าน"}
            {history.unreadCount !== undefined && ` ${history.unreadCount}`}
          </span>
        )}
      </a>
      {scoreFailed && showScores && (
        <p className="lg:col-span-2 text-sm text-muted-foreground" role="status">
          {en
            ? "Showing saved scores. We’ll retry the live update automatically."
            : "อัปเดตสกอร์ไม่ได้ กำลังแสดงข้อมูลที่บันทึกไว้และจะลองใหม่อัตโนมัติ"}
        </p>
      )}
      {failed.length > 0 && (
        <Alert className="lg:col-span-2" variant="destructive">
          <AlertDescription>
            {en ? "Could not load" : "โหลดข้อมูลต่อไปนี้ไม่สำเร็จ"}{" "}
            {failed.map((key) => sectionLabels[key][language]).join(" · ")}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => reload((n) => n + 1)}
              variant="outline"
            >
              {en ? "Retry" : "ลองใหม่"}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {message && (
        <Alert
          className="lg:col-span-2"
          role="status"
          variant={message.error ? "destructive" : "success"}
        >
          <AlertDescription>{message.text[language]}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{en ? "Favorites" : "รายการโปรด"}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {en
              ? "Find a team, player or league and select the star on its profile."
              : "ค้นหาทีม นักเตะ หรือลีก แล้วกดดาวจากหน้าโปรไฟล์"}
          </p>
          <Button asChild className="mt-4">
            <Link href={en ? "/explore?language=en" : "/explore"}>
              {en ? "Explore" : "ไปที่ Explore"}
            </Link>
          </Button>
          <div className="mt-5 flex flex-wrap gap-2">
            {pending.includes("favorites") ? (
              <Loading en={en} />
            ) : favorites.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {failed.includes("favorites")
                  ? en
                    ? "Could not load data"
                    : "โหลดข้อมูลไม่สำเร็จ"
                  : en
                    ? "You haven’t followed any teams, players or leagues yet."
                    : "ยังไม่มีทีม นักเตะ หรือลีกที่ติดตาม"}
              </p>
            ) : (
              favorites.map((favorite) => (
                <FavoriteChip
                  en={en}
                  busy={busy}
                  href={
                    favorite.unavailable
                      ? undefined
                      : footballHref(favorite.entityType, favorite.entityId, en)
                  }
                  key={`${favorite.entityType}-${favorite.entityId}`}
                  label={favoriteLabel(favorite, en)}
                  onRemove={() =>
                    void run(
                      async () => {
                        await removeMyFavorite(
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
                        reload((n) => n + 1);
                      },
                      { th: "ลบรายการโปรดไม่ได้", en: "Could not remove this favorite." },
                    )
                  }
                  variant="pill"
                />
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <Card id="followed-matches" tabIndex={-1} className="scroll-mt-24">
        <CardHeader>
          <CardTitle>{en ? "Followed matches" : "แมตช์ที่ Follow"}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {pending.includes("follows") ? (
            <Loading en={en} />
          ) : follows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {failed.includes("follows")
                ? en
                  ? "Could not load data"
                  : "โหลดข้อมูลไม่สำเร็จ"
                : en
                  ? "Follow a match from its details page."
                  : "กด Follow ได้จากหน้ารายละเอียดการแข่งขัน"}
            </p>
          ) : (
            follows.map((follow) => (
              <div className="space-y-2 pb-3" key={follow.fixtureId}>
                <FollowedMatchRow
                  en={en}
                  action={
                    <Button
                      className="text-muted-foreground"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          async () => {
                            await unfollowMatch(follow.fixtureId, await ownerRequest());
                            setFollows((rows) =>
                              rows.filter((row) => row.fixtureId !== follow.fixtureId),
                            );
                            setFeed((rows) => feedAfterRemoval(rows, follow));
                            reload((n) => n + 1);
                          },
                          { th: "ยกเลิก Follow ไม่ได้", en: "Could not unfollow this match." },
                        )
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Unfollow
                    </Button>
                  }
                  offline={failed.includes("follows") || scoreFailures.follows}
                  fixture={follow.fixture}
                />
                <div className="flex flex-wrap gap-4 px-2 text-sm">
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={follow.notificationsEnabled}
                      disabled={busy}
                      onCheckedChange={(notificationsEnabled) =>
                        void updateFollow(follow, { notificationsEnabled })
                      }
                    />
                    {en ? "Match alerts" : "แจ้งเตือนแมตช์นี้"}
                  </label>
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={follow.liveAlertsDuringQuietHours}
                      disabled={busy || !follow.notificationsEnabled}
                      onCheckedChange={(liveAlertsDuringQuietHours) =>
                        void updateFollow(follow, { liveAlertsDuringQuietHours })
                      }
                    />
                    {en ? "Live alerts during quiet hours" : "แจ้งช่วงถ่ายทอดสดแม้อยู่ในเวลาเงียบ"}
                  </label>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>{en ? "Your feed" : "Feed สำหรับคุณ"}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          {pending.includes("feed") ? (
            <Loading en={en} />
          ) : feed.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {failed.includes("feed")
                ? en
                  ? "Could not load data"
                  : "โหลดข้อมูลไม่สำเร็จ"
                : favorites.length || follows.length
                  ? en
                    ? "No matches for your favorites or follows right now."
                    : "ยังไม่มีแมตช์ที่ตรงกับรายการของคุณในช่วงนี้"
                  : en
                    ? "Add a favorite or follow a match to start your feed."
                    : "เพิ่มรายการโปรดหรือ Follow แมตช์เพื่อสร้าง Feed"}
            </p>
          ) : (
            feed.map(({ fixture, reasons }) => {
              const { status, score, scoreTone } = communityMatchInfo(
                fixture,
                en,
                failed.includes("feed") || scoreFailures.feed,
              );
              return (
                <Link
                  className="rounded-2xl border border-border bg-background p-4"
                  href={footballHref("match", fixture.id, en)}
                  key={fixture.id}
                >
                  <p className="font-label text-xs text-accent">{leagueLabel(fixture.league)}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="min-w-0 font-semibold">{communityMatchName(fixture)}</p>
                    {score && (
                      <span
                        className={`shrink-0 font-headline text-lg ${communityScoreClass[scoreTone]}`}
                      >
                        {score}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{status}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {reasons.map((reason) => feedReasonLabels[reason][language]).join(" · ")}
                  </p>
                </Link>
              );
            })
          )}
        </CardContent>
      </Card>

      {pending.includes("preferences") && <Loading en={en} />}
      {preferences && (
        <Card>
          <CardHeader>
            <CardTitle>{en ? "Notifications" : "การแจ้งเตือน"}</CardTitle>
          </CardHeader>
          <CardContent>
            <fieldset disabled={busy}>
              <div className="grid gap-3 sm:grid-cols-2">
                {notificationPreferenceLabels.map(([key, label, english]) => (
                  <Field className="flex-row items-center" key={key}>
                    <Checkbox
                      checked={Boolean(preferences[key])}
                      id={`community-pref-${key}`}
                      onCheckedChange={(checked) => editPreference(key, Boolean(checked))}
                    />
                    <FieldLabel
                      className="font-body text-sm normal-case tracking-normal"
                      htmlFor={`community-pref-${key}`}
                    >
                      {en ? english : label}
                    </FieldLabel>
                  </Field>
                ))}
              </div>
              <Field className="mt-5" orientation="horizontal">
                <FieldContent>
                  <FieldLabel
                    className="font-body text-sm normal-case tracking-normal"
                    htmlFor="community-quiet-hours"
                  >
                    {en ? "Quiet hours" : "เปิด Quiet hours"}
                  </FieldLabel>
                </FieldContent>
                <Switch
                  checked={preferences.quietHoursEnabled}
                  id="community-quiet-hours"
                  onCheckedChange={(checked) => editPreference("quietHoursEnabled", checked)}
                />
              </Field>
              <div className="mt-3 flex gap-3">
                <Field className="max-w-36">
                  <FieldLabel htmlFor="community-quiet-hours-start">
                    {en ? "Start" : "เริ่ม"}
                  </FieldLabel>
                  <Input
                    id="community-quiet-hours-start"
                    onChange={(event) => editPreference("quietHoursStart", event.target.value)}
                    type="time"
                    value={preferences.quietHoursStart}
                  />
                </Field>
                <Field className="max-w-36">
                  <FieldLabel htmlFor="community-quiet-hours-end">
                    {en ? "End" : "สิ้นสุด"}
                  </FieldLabel>
                  <Input
                    id="community-quiet-hours-end"
                    onChange={(event) => editPreference("quietHoursEnd", event.target.value)}
                    type="time"
                    value={preferences.quietHoursEnd}
                  />
                </Field>
              </div>
              <Field className="mt-4">
                <FieldLabel htmlFor="community-timezone">{en ? "Time zone" : "เขตเวลา"}</FieldLabel>
                <Input
                  id="community-timezone"
                  value={preferences.timezone}
                  maxLength={64}
                  onChange={(event) => editPreference("timezone", event.target.value)}
                  placeholder="Asia/Bangkok"
                />
              </Field>
              <label className="mt-4 flex items-center gap-2 text-sm">
                <Switch
                  checked={preferences.allowLiveDuringQuietHours}
                  onCheckedChange={(checked) =>
                    editPreference("allowLiveDuringQuietHours", checked)
                  }
                />
                {en
                  ? "Allow live alerts for all matches during quiet hours"
                  : "อนุญาตการแจ้งเตือนสดทุกแมตช์ในเวลาเงียบ"}
              </label>
            </fieldset>
            <Button
              className="mt-5"
              disabled={
                busy ||
                !hasChanges ||
                !preferences.quietHoursStart ||
                !preferences.quietHoursEnd ||
                !preferences.timezone.trim()
              }
              onClick={savePreferences}
              type="button"
            >
              {en ? "Save" : "บันทึก"}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card id="notification-history" tabIndex={-1} className="scroll-mt-24">
        <CardHeader>
          <CardTitle>{en ? "Notification history" : "ประวัติการแจ้งเตือน"}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {failed.includes("history") && (
            <Button variant="outline" onClick={() => reloadInbox((n) => n + 1)}>
              {en ? "Could not load inbox. Retry" : "โหลดกล่องแจ้งเตือนไม่ได้ ลองอีกครั้ง"}
            </Button>
          )}
          {pending.includes("history") ? (
            <Loading en={en} />
          ) : history.data.length === 0 ? (
            !failed.includes("history") && (
              <p className="text-sm text-muted-foreground">
                {en ? "No notifications yet" : "ยังไม่มีการแจ้งเตือน"}
              </p>
            )
          ) : (
            history.data.map((item) => (
              <article className="border-b border-border pb-3" key={item.id}>
                <p className="font-semibold">{item.title}</p>
                <p className="mt-1 text-sm text-foreground-warm">{item.body}</p>
                <p className="mt-1 font-label text-xs text-muted-foreground">
                  <time dateTime={item.createdAt}>
                    {new Date(item.createdAt).toLocaleString(en ? "en-GB" : "th-TH", {
                      timeZone: "Asia/Bangkok",
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>{" "}
                  ·{" "}
                  {en
                    ? englishNotificationStatusLabels[item.status]
                    : notificationStatusLabels[item.status]}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  {item.readAt ? (
                    <span className="text-xs text-muted-foreground">
                      {en ? "Read" : "อ่านแล้ว"}
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => void markRead(item)}>
                      {en ? "Mark as read" : "ทำเครื่องหมายว่าอ่านแล้ว"}
                    </Button>
                  )}
                  {item.articleId ? (
                    <Link
                      onClick={() => void markRead(item)}
                      className="text-sm text-primary"
                      href={storyHref(
                        { id: item.articleId, language: item.language === "en" ? "en" : "th" },
                        item.category === "trending_news" ? "trending" : "latest",
                      )}
                    >
                      {en ? "Read news" : "อ่านข่าว"}
                    </Link>
                  ) : item.fixtureId ? (
                    <Link
                      onClick={() => void markRead(item)}
                      className="text-sm text-primary"
                      href={
                        item.category === "ai_context"
                          ? matchAiHref(item.fixtureId, item.language, item.analysisId)
                          : matchAlertHref(
                              item.fixtureId,
                              item.language,
                              item.category === "lineup" ? "lineups" : undefined,
                            )
                      }
                    >
                      {item.category === "ai_context"
                        ? en
                          ? "View AI analysis"
                          : "ดูบทวิเคราะห์ AI"
                        : item.category === "lineup"
                          ? en
                            ? "View lineups"
                            : "ดูรายชื่อผู้เล่น"
                          : en
                            ? "View match"
                            : "ดูแมตช์"}
                    </Link>
                  ) : item.category === "breaking_news" || item.category === "trending_news" ? (
                    <Link
                      onClick={() => void markRead(item)}
                      className="text-sm text-primary"
                      href={newsHref(
                        item.language === "en" ? "en" : "th",
                        item.category === "trending_news" ? "trending" : "latest",
                      )}
                    >
                      {en ? "View news" : "ดูข่าว"}
                    </Link>
                  ) : null}
                </div>
              </article>
            ))
          )}
          {history.nextCursor && (
            <Button disabled={busy} onClick={loadMore} variant="outline">
              {en ? "Load more notifications" : "โหลดการแจ้งเตือนเพิ่มเติม"}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
