"use client";

import { authNotice, catalogEmptyMessage, favoriteLabel } from "@goal-app/config";
import {
  ApiRequestError,
  addMyFavorite,
  exploreFootballCatalog,
  getNotificationPreferences,
  getMyProfile,
  profileChanges,
  updateMyProfile,
  type UpdateProfileDto,
  listMyFavorites,
  memberRead,
  memberRequest,
  MemberChangedError,
  loadMemberSection,
  listMyMatchFollows,
  watchVisibleData,
  preferenceChanges,
  removeMyFavorite,
  unfollowMatch,
  updateNotificationPreferences,
  type FavoritesResponseDataItem,
  type FootballCatalogResponse,
  type FootballCatalogResponseDataItem,
  type MatchFollowsResponseDataItem,
  type NotificationPreferences,
  type UpdateNotificationPreferencesDto,
} from "@goal-app/api-client";
import { profileAvatarSchema } from "@goal-app/contracts";
import {
  BellNotification as BellRing,
  Clock as Clock3,
  Link as Link2,
  LogOut,
  Google,
  Facebook,
  HalfMoon as Moon,
  EditPencil as Pencil,
  Plus,
  ShieldAlert,
  Star,
  Trash as Trash2,
} from "iconoir-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import { footballHref } from "@/lib/football-links";
import { allTypes, catalogQuery } from "@/app/explore/catalog-route";
import { AuthSubmitButton } from "@/components/auth/auth-submit-button";
import { FavoriteChip } from "@/components/community/favorite-chip";
import { FollowedMatchRow } from "@/components/community/followed-match-row";
import { FootballEntityAvatar } from "@/components/football/entity-avatar";
import { SearchCombobox } from "@/components/shared/search-combobox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import { footballCatalogName as catalogName, footballCatalogDetail } from "@/lib/football-catalog";
import {
  deleteAccount,
  linkProvider,
  requestAccountPasswordReset,
  signOut,
} from "@/lib/auth/actions";
import { signOutWarning } from "@/lib/auth/sign-out-warning";

const defaultPreferences: NotificationPreferences = {
  aiContext: true,
  allowLiveDuringQuietHours: false,
  goal: true,
  halftimeFulltime: true,
  kickoffReminder: true,
  lineup: true,
  newsBreaking: false,
  quietHoursEnabled: true,
  quietHoursEnd: "07:30",
  quietHoursStart: "22:30",
  redCard: true,
  substitution: false,
  timezone: "Asia/Bangkok",
  trendingNews: false,
  yellowCard: false,
};

type BooleanPreferenceKey = {
  [Key in keyof NotificationPreferences]: NotificationPreferences[Key] extends boolean
    ? Key
    : never;
}[keyof NotificationPreferences];

const alertGroups: Array<{
  description: [string, string];
  key: BooleanPreferenceKey;
  label: string;
}> = [
  {
    description: ["เตือนก่อนการแข่งขันเริ่ม", "Remind me 15 minutes before kickoff"],
    key: "kickoffReminder",
    label: "Match Start",
  },
  {
    description: ["ประตูสำคัญจากแมตช์ที่ติดตาม", "Goals and score corrections in followed matches"],
    key: "goal",
    label: "Goals",
  },
  {
    description: ["การไล่ออกจากสนาม", "Red cards in followed matches"],
    key: "redCard",
    label: "Red Cards",
  },
  {
    description: ["ผลช่วงพักครึ่งและหลังจบเกม", "Half-time scores and final results"],
    key: "halftimeFulltime",
    label: "Half / Full Time",
  },
  {
    description: ["รายชื่อผู้เล่นตัวจริง", "Starting lineups when announced"],
    key: "lineup",
    label: "Lineups",
  },
  {
    description: ["การเปลี่ยนตัวระหว่างเกม", "Substitutions during play"],
    key: "substitution",
    label: "Substitutions",
  },
  {
    description: ["ใบเหลืองจากแมตช์ที่ติดตาม", "Yellow cards in followed matches"],
    key: "yellowCard",
    label: "Yellow Cards",
  },
  {
    description: ["AI อธิบายบริบทของเกม", "AI insights on key match events"],
    key: "aiContext",
    label: "AI Context",
  },
  {
    description: [
      "ข่าวด่วนของทีมและนักเตะที่ติดตาม",
      "Breaking news about followed teams and players",
    ],
    key: "newsBreaking",
    label: "Breaking News",
  },
  {
    description: ["ข่าวฟุตบอลที่กำลังมาแรง", "Trending football stories"],
    key: "trendingNews",
    label: "Trending News",
  },
];

type AccountUser = {
  id: string;
  avatarUrl: string | null;
  createdAt: string;
  displayName: string | null;
  email: string;
  locale: string;
  providers: string[];
  timezone: string;
};

const accountErrors = new Map<string, [string, string]>([
  [
    "session-changed",
    [
      "บัญชีที่ใช้งานเปลี่ยนไป กรุณาตรวจสอบบัญชีก่อนทำรายการอีกครั้ง",
      "The active account has changed. Check your account and try again.",
    ],
  ],
  [
    "reset-request",
    [
      "ส่งลิงก์เปลี่ยนรหัสผ่านไม่ได้ กรุณาลองอีกครั้ง",
      "Could not send the password reset link. Please try again.",
    ],
  ],
  [
    "callback",
    [
      "ลิงก์ไม่ถูกต้องหรือหมดอายุ กรุณาขอลิงก์ใหม่แล้วเปิดในเบราว์เซอร์นี้",
      "This link is invalid or expired. Request a new one and open it in this browser.",
    ],
  ],
  [
    "avatar",
    [
      "ใช้ URL รูปโปรไฟล์แบบ https:// ที่ไม่มีชื่อผู้ใช้หรือรหัสผ่าน หรือเว้นว่างไว้",
      "Use an HTTPS image URL without a username or password, or leave it blank.",
    ],
  ],
  [
    "profile",
    ["กรุณาระบุชื่อที่แสดงไม่เกิน 80 ตัวอักษร", "Enter a display name of up to 80 characters."],
  ],
  [
    "timezone",
    [
      "กรุณาระบุเขตเวลาที่ถูกต้อง เช่น Asia/Bangkok",
      "Enter a valid time zone, such as Asia/Bangkok.",
    ],
  ],
  [
    "confirmation",
    ["พิมพ์ DELETE เพื่อยืนยันการลบบัญชี", "Type DELETE to confirm account deletion."],
  ],
  [
    "delete",
    ["ยังลบบัญชีไม่ได้ กรุณาลองอีกครั้ง", "Could not delete your account. Please try again."],
  ],
]);

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function ToggleRow({
  checked,
  description,
  disabled,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  description: string;
  disabled?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field
      className="min-h-16 border border-border bg-[#1a1b1f] px-4 py-3 transition-colors hover:border-[#4c4546]"
      data-disabled={disabled || undefined}
      orientation="horizontal"
    >
      <FieldContent>
        <FieldLabel
          className="font-body text-sm font-medium normal-case tracking-normal"
          htmlFor={id}
        >
          {label}
        </FieldLabel>
        <FieldDescription>{description}</FieldDescription>
      </FieldContent>
      <Switch checked={checked} disabled={disabled} id={id} onCheckedChange={onCheckedChange} />
    </Field>
  );
}

export function AccountDashboard({
  emailEnabled = true,
  enabledProviders,
  feedback,
  profileAvailable,
  user: initialUser,
}: {
  enabledProviders: ("facebook" | "google")[];
  emailEnabled?: boolean;
  profileAvailable: boolean;
  feedback: { error?: string; linked: boolean; updated: boolean; reset?: boolean };
  user: AccountUser;
}) {
  const router = useRouter();
  const [sessionChanged, setSessionChanged] = useState(false);
  const [savedProfile, setSavedProfile] = useState<{
    source: AccountUser;
    profile: AccountUser;
  } | null>(null);
  const user = savedProfile?.source === initialUser ? savedProfile.profile : initialUser;
  const [editing, setEditing] = useState<AccountUser | null>(null);
  const [profileConflict, setProfileConflict] = useState(false);
  const [favorites, setFavorites] = useState<FavoritesResponseDataItem[]>([]);
  const [follows, setFollows] = useState<MatchFollowsResponseDataItem[]>([]);
  const [savedPreferences, setSavedPreferences] = useState<NotificationPreferences>({
    ...defaultPreferences,
    timezone: user.timezone,
  });
  const [failed, setFailed] = useState({ favorites: false, follows: false, preferences: false });
  const [attempt, setAttempt] = useState(0);
  const [searchError, setSearchError] = useState(false);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<FootballCatalogResponse | null>(null);
  const english = user.locale.toLowerCase().startsWith("en");
  const typeNames = english
    ? { league: "Leagues", team: "Teams", player: "Players" }
    : { league: "ลีก", team: "ทีม", player: "นักเตะ" };
  const unavailable = catalog?.unavailableTypes?.map((type) => typeNames[type]).join(" · ");
  const searchWarning = [
    catalog?.message && (english ? "Showing saved results" : catalog.message),
    unavailable &&
      (english ? `Could not load ${unavailable}` : `โหลดข้อมูลได้ไม่ครบ · ${unavailable}`),
  ]
    .filter(Boolean)
    .join(" · ");
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pending, setPending] = useState({ favorites: true, follows: true, preferences: true });
  const loading = pending.favorites || pending.follows || pending.preferences;
  const [scoreFailed, setScoreFailed] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<UpdateNotificationPreferencesDto>({});
  const preferences = { ...savedPreferences, ...draft };
  const changes = preferenceChanges(savedPreferences, draft);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const preferencesDisabled = pending.preferences || failed.preferences || busyKey !== null;
  const favoritesDisabled = pending.favorites || failed.favorites || busyKey !== null;
  const followsDisabled = pending.follows || failed.follows || busyKey !== null;
  const loadFailed = failed.favorites || failed.follows || failed.preferences;
  const incompleteHours = !preferences.quietHoursStart || !preferences.quietHoursEnd;
  const timeDisabled =
    preferencesDisabled ||
    (!preferences.quietHoursEnabled &&
      draft.quietHoursStart === undefined &&
      draft.quietHoursEnd === undefined);
  const canSave =
    !preferencesDisabled &&
    Object.keys(changes).length > 0 &&
    preferences.timezone.trim() &&
    !incompleteHours;

  useEffect(() => {
    const supabase = configureGoalBrowserApi({ optionalAuth: true });
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== user.id) setSessionChanged(true);
    });
    // Another tab may have received new cookies from a server action, with no browser event.
    let active = true;
    const checkOwner = () => {
      void supabase.auth
        .getSession()
        .then(({ data, error }) => {
          if (active && !error && data.session?.user.id !== user.id) setSessionChanged(true);
        })
        .catch(() => undefined);
    };
    window.addEventListener("focus", checkOwner);
    return () => {
      active = false;
      data.subscription.unsubscribe();
      window.removeEventListener("focus", checkOwner);
    };
  }, [user.id]);

  useEffect(() => {
    if (sessionChanged) router.refresh();
  }, [router, sessionChanged]);

  const accountRequest = useCallback(async () => {
    try {
      return await memberRequest(user.id, configureGoalBrowserApi());
    } catch (error) {
      if (error instanceof MemberChangedError) setSessionChanged(true);
      throw error;
    }
  }, [user.id]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadPrivateData() {
      try {
        const options = await memberRead(signal, accountRequest);
        if (signal.aborted) return;
        const settle = (key: keyof typeof pending, error: boolean) => {
          setFailed((current) => ({ ...current, [key]: error }));
          setPending((current) => ({ ...current, [key]: false }));
        };
        void loadMemberSection(
          signal,
          "favorites",
          (signal) => listMyFavorites({ ...options, signal }),
          (page) => setFavorites(page.data),
          settle,
        );
        void loadMemberSection(
          signal,
          "follows",
          (signal) => listMyMatchFollows({ ...options, signal }),
          (page) => {
            setFollows(page.data);
            setScoreFailed(false);
          },
          settle,
        );
        void loadMemberSection(
          signal,
          "preferences",
          (signal) => getNotificationPreferences({ ...options, signal }),
          (value) => {
            setDraft((edits) => preferenceChanges(value, edits));
            setSavedPreferences(value);
          },
          settle,
        );
      } catch {
        if (signal.aborted) return;
        setFailed({ favorites: true, follows: true, preferences: true });
        setPending({ favorites: false, follows: false, preferences: false });
      }
    }
    void loadPrivateData();
    return () => controller.abort();
  }, [attempt, accountRequest]);

  const hasFollows = follows.length > 0;
  useEffect(() => {
    if (sessionChanged || pending.follows || busyKey || !hasFollows) return;
    const visible = () => document.visibilityState !== "hidden";
    const scores = watchVisibleData(
      visible(),
      async (signal) => {
        const options = await accountRequest();
        signal.throwIfAborted();
        return listMyMatchFollows({ ...options, signal });
      },
      (page) => {
        setFollows(page.data);
        setScoreFailed(false);
      },
      () => setScoreFailed(true),
      60_000,
    );
    const change = () => scores.setActive(visible());
    document.addEventListener("visibilitychange", change);
    return () => {
      document.removeEventListener("visibilitychange", change);
      scores.stop();
    };
  }, [sessionChanged, pending.follows, busyKey, hasFollows, accountRequest]);

  useEffect(() => {
    const normalized = query.trim();
    if (!searchOpen || normalized.length < 2) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        configureGoalBrowserApi();
        const result = await exploreFootballCatalog(
          { limit: 8, q: normalized, types: "team,player,league" },
          { signal },
        );
        if (!signal.aborted) {
          setCatalog(result);
          setSearchError(false);
        }
      } catch {
        if (!signal.aborted) {
          setCatalog(null);
          setSearchError(true);
        }
      } finally {
        if (!signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, searchOpen]);

  const groupedFavorites = useMemo(
    () => ({
      league: favorites.filter((favorite) => favorite.entityType === "league"),
      player: favorites.filter((favorite) => favorite.entityType === "player"),
      team: favorites.filter((favorite) => favorite.entityType === "team"),
    }),
    [favorites],
  );

  const changePreference = <K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K],
  ) => {
    setMessage(null);
    setDraft((current) => {
      const next = { ...current, [key]: value };
      if (value === savedPreferences[key]) delete next[key];
      return next;
    });
  };

  const addFavorite = async (item: FootballCatalogResponseDataItem) => {
    if (favoritesDisabled) return;
    const key = `add-${item.entityType}-${item.id}`;
    setBusyKey(key);
    setMessage(null);
    try {
      const options = await accountRequest();
      await addMyFavorite(item.entityType, item.id, options);
      const favoriteResult = await listMyFavorites(options).catch(() => null);
      if (favoriteResult) setFavorites(favoriteResult.data);
      else setFailed((current) => ({ ...current, favorites: true }));
      setQuery("");
      setCatalog(null);
      setSearchOpen(false);
      setMessage({
        text: english
          ? `Following ${catalogName(item)} · ${footballCatalogDetail(item, true)}`
          : `ติดตาม ${catalogName(item)} · ${footballCatalogDetail(item, english)} แล้ว`,
        error: false,
      });
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "FAVORITES_FULL") {
        setSearchOpen(false);
        setMessage({
          text: english
            ? "You have 100 favorites. Remove one before adding another."
            : "รายการโปรดครบ 100 รายการแล้ว ลบรายการเดิมก่อนเพิ่มใหม่",
          error: true,
        });
      } else
        setMessage({
          text: english ? "Could not add this favorite." : "เพิ่มรายการติดตามไม่สำเร็จ",
          error: true,
        });
    } finally {
      setBusyKey(null);
    }
  };

  const removeFavorite = async (favorite: FavoritesResponseDataItem) => {
    if (favoritesDisabled) return;
    const key = `remove-${favorite.entityType}-${favorite.entityId}`;
    setBusyKey(key);
    setMessage(null);
    try {
      await removeMyFavorite(favorite.entityType, favorite.entityId, await accountRequest());
      setFavorites((current) =>
        current.filter(
          (item) => item.entityId !== favorite.entityId || item.entityType !== favorite.entityType,
        ),
      );
      setMessage({
        text: english
          ? `Unfollowed ${favoriteLabel(favorite, true)}`
          : `เลิกติดตาม ${favoriteLabel(favorite, english)} แล้ว`,
        error: false,
      });
    } catch {
      setMessage({
        text: english ? "Could not remove this favorite." : "ลบรายการติดตามไม่สำเร็จ",
        error: true,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const removeFollow = async (fixtureId: number) => {
    if (followsDisabled) return;
    setBusyKey(`follow-${fixtureId}`);
    setMessage(null);
    try {
      await unfollowMatch(fixtureId, await accountRequest());
      setFollows((current) => current.filter((follow) => follow.fixtureId !== fixtureId));
      setMessage({
        text: english ? `Unfollowed match #${fixtureId}` : `ยกเลิกติดตาม Match #${fixtureId} แล้ว`,
        error: false,
      });
    } catch {
      setMessage({
        text: english ? "Could not unfollow this match." : "ยกเลิกติดตามแมตช์ไม่สำเร็จ",
        error: true,
      });
    } finally {
      setBusyKey(null);
    }
  };

  async function submitProfile(patch: UpdateProfileDto | null) {
    if (!editing || busyKey !== null) return;
    setBusyKey("profile");
    setMessage(null);
    try {
      const options = await accountRequest();
      const saved = patch ? await updateMyProfile(patch, options) : await getMyProfile(options);
      if (saved.id !== user.id) {
        setSessionChanged(true);
        return;
      }
      setSavedProfile({ profile: saved, source: initialUser });
      setEditing(null);
      setProfileConflict(false);
      if (patch)
        setMessage({
          text: saved.locale.startsWith("en") ? "Profile saved" : "อัปเดตโปรไฟล์แล้ว",
          error: false,
        });
      router.refresh();
    } catch (error) {
      if ((error as { status?: number })?.status === 409) {
        setProfileConflict(true);
        setMessage({
          error: true,
          text: english
            ? "This profile changed elsewhere. Reloading will discard your draft."
            : "ข้อมูลโปรไฟล์เปลี่ยนไปจากอุปกรณ์อื่น หากโหลดใหม่จะทิ้งการแก้ไขที่ยังไม่บันทึก",
        });
      } else
        setMessage({
          error: true,
          text: english
            ? "Could not update your profile. Try again."
            : "อัปเดตโปรไฟล์ไม่ได้ กรุณาลองอีกครั้ง",
        });
    } finally {
      setBusyKey(null);
    }
  }
  function saveProfile(form: HTMLFormElement) {
    if (!editing || busyKey !== null) return;
    const data = new FormData(form);
    const result = profileChanges(editing, {
      displayName: String(data.get("displayName") ?? ""),
      avatarUrl: String(data.get("avatarUrl") ?? ""),
      locale: String(data.get("locale") ?? ""),
      timezone: String(data.get("timezone") ?? ""),
    });
    if ("error" in result) {
      const errors = {
        displayName: accountErrors.get("profile")![english ? 1 : 0],
        avatarUrl: accountErrors.get("avatar")![english ? 1 : 0],
        timezone: accountErrors.get("timezone")![english ? 1 : 0],
        locale: english ? "Choose a supported language." : "เลือกภาษาที่รองรับ",
      };
      setMessage({ error: true, text: errors[result.error] });
    } else if (result.patch) void submitProfile(result.patch);
    else {
      setEditing(null);
      setMessage(null);
    }
  }
  const savePreferences = async () => {
    if (!canSave) return;
    try {
      new Intl.DateTimeFormat("th-TH", { timeZone: preferences.timezone.trim() });
    } catch {
      setMessage({ text: accountErrors.get("timezone")![english ? 1 : 0], error: true });
      return;
    }
    setBusyKey("preferences");
    setMessage(null);
    try {
      const saved = await updateNotificationPreferences(changes, await accountRequest());
      setSavedPreferences(saved);
      setDraft({});
      setMessage({
        text: english ? "Notification preferences saved" : "บันทึกการแจ้งเตือนแล้ว",
        error: false,
      });
    } catch {
      setMessage({
        text: english
          ? "Could not save notification preferences. Please try again."
          : "บันทึกการแจ้งเตือนไม่สำเร็จ",
        error: true,
      });
    } finally {
      setBusyKey(null);
    }
  };

  if (sessionChanged)
    return (
      <main lang={english ? "en" : "th"} className="mx-auto max-w-lg px-5 py-16">
        <p role="status">
          {english
            ? "The active account changed. Reload to check your account."
            : "บัญชีที่ใช้งานเปลี่ยนไป กรุณาตรวจสอบบัญชีอีกครั้ง"}
        </p>
        <Button onClick={() => window.location.reload()} className="mt-4">
          {english ? "Reload account" : "โหลดบัญชีใหม่"}
        </Button>
      </main>
    );
  const username = user.email.split("@")[0] || "goal-fan";
  const displayName = user.displayName || username;
  const avatar = profileAvatarSchema.safeParse(user.avatarUrl);
  const memberYear = new Date(user.createdAt).getFullYear();

  return (
    <main
      lang={english ? "en" : "th"}
      className="mx-auto min-h-[calc(100vh-4.75rem)] w-full max-w-[1440px] px-4 py-8 md:px-8 md:py-10"
    >
      <section className="flex flex-col items-center gap-6 border-b border-border pb-8 text-center sm:flex-row sm:items-start sm:text-left">
        <div className="relative shrink-0">
          <FootballEntityAvatar
            className="size-32 border-2 text-5xl md:size-40"
            fallback={initials(displayName)}
            imageClassName="object-cover grayscale transition duration-300 hover:grayscale-0"
            imageUrl={avatar.success ? avatar.data : null}
            name={english ? `Profile photo of ${displayName}` : `รูปโปรไฟล์ของ ${displayName}`}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 to-transparent"
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-center pt-1 sm:items-start">
          <p className="font-label text-xs font-bold tracking-[0.12em] text-primary uppercase">
            Profile &amp; preferences
          </p>
          <h1 className="mt-2 break-words font-headline text-4xl leading-none uppercase sm:text-5xl">
            {displayName}
          </h1>
          <p className="mt-3 font-label text-xs tracking-[0.08em] text-muted-foreground uppercase">
            @{username} · Member since {Number.isNaN(memberYear) ? "—" : memberYear}
          </p>
          <Button
            className="mt-5"
            disabled={!profileAvailable || busyKey === "profile"}
            onClick={() => {
              setEditing(editing ? null : user);
              setProfileConflict(false);
              setMessage(null);
            }}
            variant="outline"
          >
            <Pencil /> {editing ? "Close editor" : "Edit profile"}
          </Button>
        </div>
      </section>

      {(feedback.updated || feedback.linked || feedback.error || feedback.reset) && (
        <Alert
          className="mt-5"
          role={feedback.error ? "alert" : "status"}
          variant={feedback.error ? "destructive" : "success"}
        >
          <AlertDescription className="text-current">
            {feedback.error
              ? (signOutWarning(feedback.error, english) ??
                authNotice(feedback.error, english) ??
                accountErrors.get(feedback.error)?.[english ? 1 : 0] ??
                (english
                  ? "Check your details and try again."
                  : "ดำเนินการไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองใหม่"))
              : feedback.reset
                ? english
                  ? "Open the email link in this browser to change your password."
                  : "เปิดลิงก์ในอีเมลจากเบราว์เซอร์นี้เพื่อเปลี่ยนรหัสผ่าน"
                : feedback.updated
                  ? english
                    ? "Profile updated."
                    : "อัปเดตโปรไฟล์แล้ว"
                  : english
                    ? "Account linked."
                    : "เชื่อมต่อบัญชีแล้ว"}
          </AlertDescription>
        </Alert>
      )}

      {message && (
        <Alert
          className="mt-5"
          role={message.error ? "alert" : "status"}
          variant={message.error ? "destructive" : "success"}
        >
          <AlertDescription className="text-current">{message.text}</AlertDescription>
        </Alert>
      )}

      {!profileAvailable && (
        <Alert className="mt-5" variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3 text-current">
            {english ? "Could not load your profile." : "โหลดโปรไฟล์ไม่สำเร็จ"}
            <Button onClick={() => router.refresh()} size="sm" variant="outline">
              {english ? "Retry" : "ลองใหม่"}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {loading ? (
        <p className="mt-5 flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner />{" "}
          {english
            ? "Loading favorites, followed matches and notifications…"
            : "กำลังโหลดข้อมูลการติดตามและการแจ้งเตือน…"}
        </p>
      ) : (
        loadFailed && (
          <Alert className="mt-5" variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-3 text-current">
              {english ? "Could not load" : "โหลดข้อมูลไม่สำเร็จ"}{" "}
              {[
                failed.favorites && (english ? "Favorites" : "รายการโปรด"),
                failed.follows && (english ? "Followed matches" : "แมตช์ที่ติดตาม"),
                failed.preferences && (english ? "Notifications" : "การแจ้งเตือน"),
              ]
                .filter(Boolean)
                .join(" · ")}
              <Button
                disabled={busyKey !== null}
                onClick={() => {
                  setPending({ favorites: true, follows: true, preferences: true });
                  setAttempt((value) => value + 1);
                }}
                size="sm"
                variant="outline"
              >
                {english ? "Retry" : "ลองใหม่"}
              </Button>
            </AlertDescription>
          </Alert>
        )
      )}

      {editing && profileAvailable && (
        <Card className="mt-6 shadow-[4px_4px_0_#000]">
          <CardHeader>
            <CardTitle>Edit Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                saveProfile(event.currentTarget);
              }}
            >
              <fieldset className="grid gap-4 md:grid-cols-2" disabled={busyKey === "profile"}>
                <input name="owner" type="hidden" value={user.id} />
                <Field>
                  <FieldLabel htmlFor="profile-display-name">Display name</FieldLabel>
                  <Input
                    defaultValue={editing.displayName ?? ""}
                    id="profile-display-name"
                    maxLength={80}
                    name="displayName"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="profile-avatar-url">Avatar URL (HTTPS)</FieldLabel>
                  <Input
                    defaultValue={editing.avatarUrl ?? ""}
                    maxLength={2048}
                    id="profile-avatar-url"
                    name="avatarUrl"
                    placeholder="https://..."
                    type="url"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="profile-locale">Language</FieldLabel>
                  <NativeSelect defaultValue={editing.locale} id="profile-locale" name="locale">
                    {!["th-TH", "en-US"].includes(editing.locale) && (
                      <NativeSelectOption value={editing.locale}>
                        {editing.locale}
                      </NativeSelectOption>
                    )}
                    <NativeSelectOption value="th-TH">ไทย</NativeSelectOption>
                    <NativeSelectOption value="en-US">English</NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="profile-timezone">Timezone</FieldLabel>
                  <Input
                    defaultValue={editing.timezone}
                    id="profile-timezone"
                    maxLength={64}
                    name="timezone"
                    placeholder="Asia/Bangkok"
                    required
                  />
                </Field>
                <div className="flex flex-wrap gap-3 md:col-span-2">
                  <Button disabled={busyKey !== null} type="submit">
                    {busyKey === "profile" ? <Spinner /> : "Save profile"}
                  </Button>
                  {profileConflict && (
                    <Button
                      disabled={busyKey !== null}
                      type="button"
                      variant="outline"
                      onClick={() => void submitProfile(null)}
                    >
                      {english ? "Reload latest profile" : "โหลดโปรไฟล์ล่าสุด"}
                    </Button>
                  )}
                </div>
              </fieldset>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <Card className="shadow-[4px_4px_0_#000]">
            <CardHeader className="flex flex-row items-center gap-2">
              <Star className="size-5 fill-primary text-primary" />
              <CardTitle>Following</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="relative z-20">
                <SearchCombobox
                  aria-label={
                    english
                      ? "Search teams, players or leagues to follow"
                      : "ค้นหาทีม นักเตะ หรือลีกเพื่อติดตาม"
                  }
                  autoComplete="off"
                  disabled={favoritesDisabled}
                  className="border-0 border-b-2 border-[#4c4546] bg-surface-elevated focus-within:ring-0"
                  emptyContent={catalogEmptyMessage(query, english)}
                  footer={
                    !searching && (
                      <div className="space-y-2 border-t border-border px-4 py-3 text-sm">
                        {searchWarning && (
                          <p role="status" className="text-muted-foreground">
                            {searchWarning}
                          </p>
                        )}
                        <Link
                          className="inline-block text-primary hover:underline"
                          href={`/explore${catalogQuery(query, allTypes, english)}`}
                          prefetch={false}
                        >
                          {english ? "See all results in Explore" : "ดูผลทั้งหมดใน Explore"}
                        </Link>
                      </div>
                    )
                  }
                  getItemKey={(item) => `${item.entityType}-${item.id}`}
                  getItemValue={(item) =>
                    `${catalogName(item)} ${item.entityType} ${footballCatalogDetail(item, english)}`
                  }
                  inputClassName="font-label text-xs"
                  isItemDisabled={(item) =>
                    favorites.some(
                      (favorite) =>
                        favorite.entityType === item.entityType && favorite.entityId === item.id,
                    ) || busyKey !== null
                  }
                  items={catalog?.data ?? []}
                  loading={searching}
                  maxLength={80}
                  onChange={(event) => {
                    const nextQuery = event.target.value;
                    setQuery(nextQuery);
                    const ready = nextQuery.trim().length >= 2;
                    setSearchOpen(ready);
                    setCatalog(null);
                    setSearching(ready);
                    setSearchError(false);
                  }}
                  onFocus={() => setSearchOpen(query.trim().length >= 2)}
                  onItemSelect={(item) => void addFavorite(item)}
                  onOpenChange={(nextOpen) => setSearchOpen(nextOpen && query.trim().length >= 2)}
                  open={searchOpen}
                  placeholder={
                    english ? "Search teams, players, leagues..." : "เช่น แมนยู เมสซี่ หรือไทยลีก"
                  }
                  renderItem={(item) => {
                    const alreadyFollowing = favorites.some(
                      (favorite) =>
                        favorite.entityType === item.entityType && favorite.entityId === item.id,
                    );
                    return (
                      <div className="flex w-full items-center justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{catalogName(item)}</span>
                          <span className="font-label text-[0.65rem] tracking-[0.1em] text-muted-foreground uppercase">
                            {item.entityType} · {footballCatalogDetail(item, english)}
                          </span>
                        </span>
                        <span className="flex items-center gap-1 font-label text-[0.65rem] text-primary uppercase">
                          {alreadyFollowing ? (
                            "Following"
                          ) : (
                            <>
                              <Plus className="size-3" /> Add
                            </>
                          )}
                        </span>
                      </div>
                    );
                  }}
                  statusContent={
                    searching ? (
                      <span className="font-label text-xs text-primary uppercase">
                        {english ? "Searching…" : "กำลังค้นหา…"}
                      </span>
                    ) : searchError ? (
                      <span role="alert" className="text-destructive">
                        {english
                          ? "Search failed. Please try again."
                          : "ค้นหาไม่สำเร็จ กรุณาลองใหม่"}
                      </span>
                    ) : undefined
                  }
                  type="search"
                  value={query}
                />
              </div>

              <div className="mt-6 space-y-5" aria-busy={pending.favorites}>
                {(
                  [
                    ["team", "Teams"],
                    ["player", "Players"],
                    ["league", "Leagues"],
                  ] as const
                ).map(([type, label]) => (
                  <section key={type}>
                    <h3 className="border-b border-border pb-1 font-label text-xs tracking-[0.1em] text-muted-foreground uppercase">
                      {label}
                    </h3>
                    <div className="mt-3 flex min-h-9 flex-wrap gap-2">
                      {groupedFavorites[type].map((favorite) => (
                        <FavoriteChip
                          en={english}
                          busy={favoritesDisabled}
                          href={
                            favorite.unavailable
                              ? undefined
                              : footballHref(favorite.entityType, favorite.entityId, english)
                          }
                          key={`${favorite.entityType}-${favorite.entityId}`}
                          label={favoriteLabel(favorite, english)}
                          onRemove={() => void removeFavorite(favorite)}
                        />
                      ))}
                      {!pending.favorites &&
                        !failed.favorites &&
                        groupedFavorites[type].length === 0 && (
                          <p className="py-2 text-sm text-muted-foreground">
                            {english ? "No favorites yet." : "ยังไม่มีรายการที่ติดตาม"}
                          </p>
                        )}
                    </div>
                  </section>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-[4px_4px_0_#000]">
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <Clock3 className="size-5 text-primary" />
                <CardTitle>Followed Matches</CardTitle>
              </div>
              <Button asChild size="sm" variant="ghost">
                <Link href="/fixtures">Find matches</Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {scoreFailed && hasFollows && (
                <p className="text-sm text-muted-foreground" role="status">
                  {english
                    ? "Showing saved scores. Live updates will retry automatically."
                    : "อัปเดตสกอร์ไม่ได้ กำลังแสดงข้อมูลที่บันทึกไว้และจะลองใหม่อัตโนมัติ"}
                </p>
              )}
              {!pending.follows && !failed.follows && follows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {english ? "No followed matches yet." : "ยังไม่มีแมตช์ที่ติดตาม"}
                </p>
              ) : (
                follows.map((follow) => (
                  <FollowedMatchRow
                    action={
                      <Button
                        className="text-muted-foreground hover:text-destructive"
                        disabled={followsDisabled}
                        onClick={() => void removeFollow(follow.fixtureId)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Unfollow
                      </Button>
                    }
                    en={english}
                    offline={scoreFailed || failed.follows}
                    fixture={follow.fixture}
                    key={follow.fixtureId}
                  />
                ))
              )}
            </CardContent>
          </Card>

          <Card className="shadow-[4px_4px_0_#000]">
            <CardHeader className="flex flex-row items-center gap-2">
              <Link2 className="size-5 text-primary" />
              <CardTitle>Account</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="break-all text-sm text-muted-foreground">{user.email}</p>
              <p className="mt-2 font-label text-[0.65rem] tracking-[0.08em] text-muted-foreground uppercase">
                Connected: {user.providers.length ? user.providers.join(" · ") : "email"}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {enabledProviders
                  .filter((provider) => !user.providers.includes(provider))
                  .map((provider) => {
                    const ProviderIcon = provider === "google" ? Google : Facebook;
                    return (
                      <form action={linkProvider} key={provider}>
                        <input name="owner" type="hidden" value={user.id} />
                        <input name="provider" type="hidden" value={provider} />
                        <Button size="sm" type="submit" variant="outline">
                          <ProviderIcon /> Connect {provider}
                        </Button>
                      </form>
                    );
                  })}
                {emailEnabled && user.email && user.providers.includes("email") && (
                  <form action={requestAccountPasswordReset}>
                    <input name="owner" type="hidden" value={user.id} />
                    <AuthSubmitButton variant="outline" pendingLabel="Sending…">
                      Change password
                    </AuthSubmitButton>
                  </form>
                )}
                <form action={signOut}>
                  <input name="owner" type="hidden" value={user.id} />
                  <Button size="sm" type="submit" variant="secondary">
                    <LogOut /> Sign out
                  </Button>
                </form>
              </div>
            </CardContent>
          </Card>

          <Card className="border-destructive/50 bg-destructive/5">
            <CardHeader className="flex flex-row items-center gap-2 border-destructive/30">
              <ShieldAlert className="size-5 text-destructive" />
              <CardTitle className="text-destructive">Danger Zone</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-6 text-muted-foreground">
                {english
                  ? "Your sessions will end immediately. Personal data will be deleted within 7 days under our privacy policy."
                  : "เซสชันจะถูกเพิกถอนทันที และข้อมูลส่วนบุคคลจะถูกลบตามนโยบายภายใน 7 วัน"}
              </p>
              <form action={deleteAccount} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
                <input name="owner" type="hidden" value={user.id} />
                <Field>
                  <FieldLabel className="sr-only" htmlFor="delete-account-confirmation">
                    {english
                      ? "Type DELETE to confirm account deletion."
                      : "พิมพ์ DELETE เพื่อยืนยันการลบบัญชี"}
                  </FieldLabel>
                  <Input
                    className="border-destructive/50 focus-visible:border-destructive focus-visible:ring-destructive/30"
                    id="delete-account-confirmation"
                    name="confirmation"
                    placeholder={english ? "Type DELETE to confirm" : "พิมพ์ DELETE เพื่อยืนยัน"}
                    required
                  />
                </Field>
                <Button type="submit" variant="destructive">
                  <Trash2 /> Delete account
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-5">
          <Card className="shadow-[4px_4px_0_#000]">
            <CardHeader className="flex flex-row items-center gap-2">
              <BellRing className="size-5 fill-primary/15 text-primary" />
              <CardTitle>Alerts</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {alertGroups.map((preference) => (
                <ToggleRow
                  checked={Boolean(preferences[preference.key])}
                  description={preference.description[english ? 1 : 0]}
                  disabled={preferencesDisabled}
                  key={preference.key}
                  label={preference.label}
                  onCheckedChange={(checked) => changePreference(preference.key, checked)}
                />
              ))}
              <Button
                className="mt-3 w-full"
                disabled={!canSave}
                onClick={() => void savePreferences()}
              >
                {busyKey === "preferences" && <Spinner />}
                Save alerts
              </Button>
            </CardContent>
          </Card>

          <Card className="shadow-[4px_4px_0_#000]">
            <CardHeader className="flex flex-row items-center gap-2">
              <Moon className="size-5 text-primary" />
              <CardTitle>Preferences</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4 py-1">
                <div>
                  <p className="font-medium">Theme</p>
                  <p className="text-xs text-muted-foreground">GOAL high-contrast dark theme</p>
                </div>
                <span className="border border-border bg-surface-elevated px-3 py-1.5 font-label text-xs font-bold text-primary uppercase">
                  Dark
                </span>
              </div>
              <ToggleRow
                checked={preferences.quietHoursEnabled}
                description={
                  english
                    ? "Pause notifications during the selected hours."
                    : "พักการแจ้งเตือนตามช่วงเวลาที่กำหนด"
                }
                disabled={preferencesDisabled}
                label="Quiet Hours"
                onCheckedChange={(checked) => changePreference("quietHoursEnabled", checked)}
              />
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel
                    className="text-[0.65rem] text-muted-foreground"
                    htmlFor="quiet-hours-start"
                  >
                    From
                  </FieldLabel>
                  <Input
                    disabled={timeDisabled}
                    aria-invalid={!preferences.quietHoursStart}
                    aria-describedby={incompleteHours ? "quiet-hours-error" : undefined}
                    id="quiet-hours-start"
                    onChange={(event) => {
                      changePreference("quietHoursStart", event.target.value);
                    }}
                    type="time"
                    value={preferences.quietHoursStart}
                  />
                </Field>
                <Field>
                  <FieldLabel
                    className="text-[0.65rem] text-muted-foreground"
                    htmlFor="quiet-hours-end"
                  >
                    To
                  </FieldLabel>
                  <Input
                    disabled={timeDisabled}
                    aria-invalid={!preferences.quietHoursEnd}
                    aria-describedby={incompleteHours ? "quiet-hours-error" : undefined}
                    id="quiet-hours-end"
                    onChange={(event) => {
                      changePreference("quietHoursEnd", event.target.value);
                    }}
                    type="time"
                    value={preferences.quietHoursEnd}
                  />
                </Field>
              </div>
              {incompleteHours && (
                <p id="quiet-hours-error" role="alert" className="text-sm text-destructive">
                  {english
                    ? "Enter both times before saving."
                    : "กรอกเวลาเริ่มและสิ้นสุดให้ครบก่อนบันทึก"}
                </p>
              )}
              <Field>
                <FieldLabel
                  className="text-[0.65rem] text-muted-foreground"
                  htmlFor="notification-timezone"
                >
                  Notification timezone
                </FieldLabel>
                <Input
                  disabled={preferencesDisabled}
                  id="notification-timezone"
                  maxLength={64}
                  onChange={(event) => {
                    changePreference("timezone", event.target.value);
                  }}
                  placeholder="Asia/Bangkok"
                  value={preferences.timezone}
                />
              </Field>
              <ToggleRow
                checked={preferences.allowLiveDuringQuietHours}
                description={
                  english
                    ? "Allow live alerts for followed matches during quiet hours."
                    : "รับแจ้งเตือนสดของแมตช์ที่ติดตามในช่วงงดรบกวน"
                }
                disabled={preferencesDisabled}
                label={english ? "Live alerts during quiet hours" : "แจ้งเตือนสดช่วงงดรบกวน"}
                onCheckedChange={(checked) =>
                  changePreference("allowLiveDuringQuietHours", checked)
                }
              />
              <Button className="w-full" disabled={!canSave} onClick={() => void savePreferences()}>
                Save preferences
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}
