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
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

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

const preferenceLabels: Array<[keyof NotificationPreferences, string]> = [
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
];

function Loading() {
  return (
    <div className="mt-10 flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Spinner /> กำลังโหลดข้อมูลของคุณ…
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

export function CommunityDashboard() {
  const userId = useCommunityUser();
  if (userId === undefined) return <Loading />;
  if (userId) return <PersonalDashboard key={userId} userId={userId} />;
  return <GuestDashboard />;
}

function GuestDashboard() {
  const section = useSyncExternalStore(watchSection, communitySection, () => "");
  return (
    <section className="mt-8 rounded-[2rem] border border-primary/30 bg-surface p-8 text-center">
      <h2 className="font-headline text-4xl font-bold">สร้างหน้าฟุตบอลที่เป็นของคุณ</h2>
      <p className="mx-auto mt-3 max-w-xl text-foreground-warm">
        เข้าสู่ระบบเพื่อติดตามทีม นักเตะ ลีก และแมตช์ พร้อมควบคุมการแจ้งเตือนทุกประเภท
      </p>
      <Button asChild className="mt-6">
        <Link
          href={
            section
              ? "/login?next=" + encodeURIComponent("/community#" + section)
              : "/login?next=/community"
          }
        >
          เข้าสู่ระบบ
        </Link>
      </Button>
    </section>
  );
}

const sectionLabels: Record<CommunitySection, string> = {
  favorites: "รายการโปรด",
  follows: "แมตช์ที่ติดตาม",
  feed: "Feed",
  preferences: "การตั้งค่าแจ้งเตือน",
  history: "ประวัติการแจ้งเตือน",
};
function PersonalDashboard({ userId }: { userId: string }) {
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
  const [failed, setFailed] = useState<string[]>([]);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const [scoreFailures, setScoreFailures] = useState<Record<ScoreSection, boolean>>({
    feed: false,
    follows: false,
  });
  const scoreFailed = scoreFailures.feed || scoreFailures.follows;
  const settle = useCallback((key: CommunitySection, error: boolean) => {
    if (!error && (key === "feed" || key === "follows"))
      setScoreFailures((current) => (current[key] ? { ...current, [key]: false } : current));
    setPending((current) => (current.includes(key) ? current.filter((x) => x !== key) : current));
    const label = sectionLabels[key];
    setFailed((current) =>
      error ? [...current.filter((x) => x !== label), label] : current.filter((x) => x !== label),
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

  async function run(action: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({
        text:
          error instanceof MemberChangedError
            ? "บัญชีที่ใช้งานเปลี่ยนไป กรุณาโหลดหน้าใหม่"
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
    return run(async () => {
      const { follow: saved } = await followMatch(follow.fixtureId, options, await ownerRequest());
      if (!saved) throw new Error("Missing follow");
      followVersion.current++;
      settle("follows", false);
      setFollows((rows) =>
        rows.map((row) => (row.fixtureId === saved.fixtureId ? { ...row, ...saved } : row)),
      );
    }, "บันทึกการแจ้งเตือนของแมตช์ไม่สำเร็จ");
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
      setMessage({ text: "กรุณาระบุเขตเวลาให้ถูกต้อง เช่น Asia/Bangkok", error: true });
      return;
    }
    await run(async () => {
      setSavedPreferences(await updateNotificationPreferences(changes, await ownerRequest()));
      saveVersion.current++;
      settle("preferences", false);
      setEdits({});
      setMessage({ text: "บันทึกการแจ้งเตือนแล้ว" });
    }, "บันทึกการแจ้งเตือนไม่สำเร็จ");
  }

  async function markRead(item: NotificationHistoryResponse["data"][number]) {
    if (item.readAt) return;
    try {
      const saved = await markMyNotificationRead(item.id, await ownerRequest());
      setHistory((current) => confirmNotificationRead(current, saved.id, saved.readAt));
      setMessage((current) => (current?.text === "บันทึกสถานะการอ่านไม่สำเร็จ" ? null : current));
    } catch {
      setMessage({ text: "บันทึกสถานะการอ่านไม่สำเร็จ", error: true });
    }
  }

  function loadMore() {
    const cursor = history.nextCursor;
    if (!cursor) return;
    return run(async () => {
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
    }, "โหลดประวัติการแจ้งเตือนเพิ่มเติมไม่สำเร็จ");
  }

  if (!loaded) return <Loading />;
  return (
    <div className="mt-8 grid gap-5 lg:grid-cols-2">
      <a
        className="flex min-h-12 items-center justify-between gap-2 border border-border bg-card px-4 py-3 font-semibold hover:border-primary focus-visible:outline-primary lg:col-span-2"
        href="#notification-history"
      >
        เปิดกล่องแจ้งเตือน
        {(history.unreadCount !== undefined
          ? history.unreadCount > 0
          : history.data.some((item) => !item.readAt)) && (
          <span className="text-sm text-primary" aria-live="polite">
            ยังไม่ได้อ่าน{history.unreadCount !== undefined && ` ${history.unreadCount}`}
          </span>
        )}
      </a>
      {scoreFailed && showScores && (
        <p className="lg:col-span-2 text-sm text-muted-foreground" role="status">
          อัปเดตสกอร์ไม่ได้ กำลังแสดงข้อมูลที่บันทึกไว้และจะลองใหม่อัตโนมัติ
        </p>
      )}
      {failed.length > 0 && (
        <Alert className="lg:col-span-2" variant="destructive">
          <AlertDescription>
            โหลดข้อมูลต่อไปนี้ไม่สำเร็จ {failed.join(" · ")}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => reload((n) => n + 1)}
              variant="outline"
            >
              ลองใหม่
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
          <AlertDescription>{message.text}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>รายการโปรด</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            ค้นหาทีม นักเตะ หรือลีก แล้วกดดาวจากหน้าโปรไฟล์
          </p>
          <Button asChild className="mt-4">
            <Link href="/explore">ไปที่ Explore</Link>
          </Button>
          <div className="mt-5 flex flex-wrap gap-2">
            {pending.includes("favorites") ? (
              <Loading />
            ) : favorites.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {failed.includes("รายการโปรด")
                  ? "โหลดข้อมูลไม่สำเร็จ"
                  : "ยังไม่มีทีม นักเตะ หรือลีกที่ติดตาม"}
              </p>
            ) : (
              favorites.map((favorite) => (
                <FavoriteChip
                  busy={busy}
                  href={
                    favorite.unavailable
                      ? undefined
                      : `/${favorite.entityType}/${favorite.entityId}`
                  }
                  key={`${favorite.entityType}-${favorite.entityId}`}
                  label={favoriteLabel(favorite, false)}
                  onRemove={() =>
                    void run(async () => {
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
                    }, "ลบรายการโปรดไม่ได้")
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
          <CardTitle>แมตช์ที่ Follow</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {pending.includes("follows") ? (
            <Loading />
          ) : follows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {failed.includes("แมตช์ที่ติดตาม")
                ? "โหลดข้อมูลไม่สำเร็จ"
                : "กด Follow ได้จากหน้ารายละเอียดการแข่งขัน"}
            </p>
          ) : (
            follows.map((follow) => (
              <div className="space-y-2 pb-3" key={follow.fixtureId}>
                <FollowedMatchRow
                  action={
                    <Button
                      className="text-muted-foreground"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await unfollowMatch(follow.fixtureId, await ownerRequest());
                          setFollows((rows) =>
                            rows.filter((row) => row.fixtureId !== follow.fixtureId),
                          );
                          setFeed((rows) => feedAfterRemoval(rows, follow));
                          reload((n) => n + 1);
                        }, "ยกเลิก Follow ไม่ได้")
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Unfollow
                    </Button>
                  }
                  offline={failed.includes("แมตช์ที่ติดตาม") || scoreFailures.follows}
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
                    แจ้งเตือนแมตช์นี้
                  </label>
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={follow.liveAlertsDuringQuietHours}
                      disabled={busy || !follow.notificationsEnabled}
                      onCheckedChange={(liveAlertsDuringQuietHours) =>
                        void updateFollow(follow, { liveAlertsDuringQuietHours })
                      }
                    />
                    แจ้งช่วงถ่ายทอดสดแม้อยู่ในเวลาเงียบ
                  </label>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Feed สำหรับคุณ</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          {pending.includes("feed") ? (
            <Loading />
          ) : feed.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {failed.includes("Feed")
                ? "โหลดข้อมูลไม่สำเร็จ"
                : favorites.length || follows.length
                  ? "ยังไม่มีแมตช์ที่ตรงกับรายการของคุณในช่วงนี้"
                  : "เพิ่มรายการโปรดหรือ Follow แมตช์เพื่อสร้าง Feed"}
            </p>
          ) : (
            feed.map(({ fixture, reasons }) => {
              const { status, score, scoreTone } = communityMatchInfo(
                fixture,
                false,
                failed.includes("Feed") || scoreFailures.feed,
              );
              return (
                <Link
                  className="rounded-2xl border border-border bg-background p-4"
                  href={`/match/${fixture.id}`}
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
                    {reasons.map((reason) => feedReasonLabels[reason].th).join(" · ")}
                  </p>
                </Link>
              );
            })
          )}
        </CardContent>
      </Card>

      {pending.includes("preferences") && <Loading />}
      {preferences && (
        <Card>
          <CardHeader>
            <CardTitle>การแจ้งเตือน</CardTitle>
          </CardHeader>
          <CardContent>
            <fieldset disabled={busy}>
              <div className="grid gap-3 sm:grid-cols-2">
                {preferenceLabels.map(([key, label]) => (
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
                      {label}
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
                    เปิด Quiet hours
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
                  <FieldLabel htmlFor="community-quiet-hours-start">เริ่ม</FieldLabel>
                  <Input
                    id="community-quiet-hours-start"
                    onChange={(event) => editPreference("quietHoursStart", event.target.value)}
                    type="time"
                    value={preferences.quietHoursStart}
                  />
                </Field>
                <Field className="max-w-36">
                  <FieldLabel htmlFor="community-quiet-hours-end">สิ้นสุด</FieldLabel>
                  <Input
                    id="community-quiet-hours-end"
                    onChange={(event) => editPreference("quietHoursEnd", event.target.value)}
                    type="time"
                    value={preferences.quietHoursEnd}
                  />
                </Field>
              </div>
              <Field className="mt-4">
                <FieldLabel htmlFor="community-timezone">เขตเวลา</FieldLabel>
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
                อนุญาตการแจ้งเตือนสดทุกแมตช์ในเวลาเงียบ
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
              บันทึก
            </Button>
          </CardContent>
        </Card>
      )}

      <Card id="notification-history" tabIndex={-1} className="scroll-mt-24">
        <CardHeader>
          <CardTitle>ประวัติการแจ้งเตือน</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {failed.includes(sectionLabels.history) && (
            <Button variant="outline" onClick={() => reloadInbox((n) => n + 1)}>
              โหลดกล่องแจ้งเตือนไม่ได้ ลองอีกครั้ง
            </Button>
          )}
          {pending.includes("history") ? (
            <Loading />
          ) : history.data.length === 0 ? (
            !failed.includes(sectionLabels.history) && (
              <p className="text-sm text-muted-foreground">ยังไม่มีการแจ้งเตือน</p>
            )
          ) : (
            history.data.map((item) => (
              <article className="border-b border-border pb-3" key={item.id}>
                <p className="font-semibold">{item.title}</p>
                <p className="mt-1 text-sm text-foreground-warm">{item.body}</p>
                <p className="mt-1 font-label text-xs text-muted-foreground">
                  <time dateTime={item.createdAt}>
                    {new Date(item.createdAt).toLocaleString("th-TH", {
                      timeZone: "Asia/Bangkok",
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>{" "}
                  · {notificationStatusLabels[item.status]}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  {item.readAt ? (
                    <span className="text-xs text-muted-foreground">อ่านแล้ว</span>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => void markRead(item)}>
                      ทำเครื่องหมายว่าอ่านแล้ว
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
                      อ่านข่าว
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
                        ? "ดูบทวิเคราะห์ AI"
                        : item.category === "lineup"
                          ? "ดูรายชื่อผู้เล่น"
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
                      ดูข่าว
                    </Link>
                  ) : null}
                </div>
              </article>
            ))
          )}
          {history.nextCursor && (
            <Button disabled={busy} onClick={loadMore} variant="outline">
              โหลดการแจ้งเตือนเพิ่มเติม
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
