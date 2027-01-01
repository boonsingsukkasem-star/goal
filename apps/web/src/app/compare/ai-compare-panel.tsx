"use client";

import {
  catalogEmptyMessage,
  catalogNotice,
  defaultTimeZone,
  recentMatchScore,
  teamContext,
  playerContext,
} from "@goal-app/config";
import {
  ApiRequestError,
  memberRequest,
  isSessionError,
  getAiComparison,
  getFootballPlayer,
  getFootballTeam,
  listFootballComparisonOptions,
  requestAiComparison,
  type AiComparisonResponse,
  type FootballComparisonOptionsResponse,
  type FootballComparisonOptionsResponseDataItem,
  type FootballPlayerProfile,
  type FootballTeamProfile,
} from "@goal-app/api-client";
import {
  aiComparisonRequestResponseSchema,
  footballComparisonOptionSchema,
} from "@goal-app/contracts";
import {
  Activity,
  ArrowSeparate as ArrowRightLeft,
  Brain as BrainCircuit,
  Calendar as CalendarDays,
  WarningTriangle as TriangleAlert,
} from "iconoir-react";
import Link from "next/link";
import { footballHref } from "@/lib/football-links";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { aiMessages } from "@/components/ai/ai-messages";
import { pollAiResult } from "@/components/ai/poll-ai-result";
import { reservationTimeout, useAiReservation } from "@/components/ai/use-ai-reservation";
import { FootballEntityAvatar } from "@/components/football/entity-avatar";
import { SearchCombobox } from "@/components/shared/search-combobox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { watchBrowserOwner } from "@/lib/auth/watch-browser-owner";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import { playerMatchStats } from "@/lib/player-match";
import { isFixtureFinished } from "@/lib/fixture-status";
import { footballCatalogName as itemName } from "@/lib/football-catalog";

import { comparisonHref, type ComparisonRoute } from "./comparison-link";

type EntityType = "player" | "team";
type ComparableItem = Extract<
  FootballComparisonOptionsResponseDataItem,
  { entityType: EntityType }
>;
type EntityProfile = FootballPlayerProfile | FootballTeamProfile;
type ProfileState = (EntityProfile & { refreshing?: boolean }) | "error" | null;
function profileOption(profile: ProfileState): ComparableItem | null {
  if (!profile || profile === "error") return null;
  return "player" in profile
    ? { ...profile.player, entityType: "player" }
    : { ...profile.team, entityType: "team" };
}

const emptyCatalogItems: FootballComparisonOptionsResponseDataItem[] = [];

const pendingComparisonKey = "goal.pending-comparison";
const lastComparisonKey = "goal.last-comparison";

type OutputLanguage = AiComparisonResponse["language"];
function outputLanguage(value: unknown): OutputLanguage {
  return value === "en" ? "en" : "th";
}

// Store only the owner, language and a validated pointer. Results always come from the
// authenticated API, even on a reload. Storage is optional in private browsers.
function saveComparison(owner?: string, comparisonId?: string, language?: OutputLanguage) {
  try {
    if (owner && comparisonId) {
      sessionStorage.setItem(lastComparisonKey, JSON.stringify({ owner, comparisonId, language }));
    } else {
      sessionStorage.removeItem(lastComparisonKey);
    }
  } catch {
    // Comparing still works without reload recovery.
  }
}

function savedComparison(owner: string) {
  try {
    const raw = sessionStorage.getItem(lastComparisonKey);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (saved.owner === owner) {
      return {
        comparisonId: aiComparisonRequestResponseSchema.shape.comparisonId.parse(
          saved.comparisonId,
        ),
        language: outputLanguage(saved.language),
      };
    }
  } catch {
    // Ignore malformed or unavailable session storage.
  }
  saveComparison();
  return null;
}

export function pendingComparison(raw: string | null, now: number) {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (
      typeof saved.savedAt !== "number" ||
      now < saved.savedAt ||
      now - saved.savedAt > 30 * 60_000
    )
      return null;
    const left = saved.left ? footballComparisonOptionSchema.parse(saved.left) : null;
    const right = saved.right ? footballComparisonOptionSchema.parse(saved.right) : null;
    if (!left && !right) return null;
    if (left && right && (left.entityType !== right.entityType || left.id === right.id))
      return null;
    return { left, right, language: outputLanguage(saved.language) };
  } catch {
    return null;
  }
}

export function recentTeamFixtures(fixtures: FootballTeamProfile["fixtures"]) {
  return fixtures
    .filter((fixture) => !fixture.isLive && isFixtureFinished(fixture))
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
    .slice(0, 5);
}

function itemMeta(item: ComparableItem, en: boolean) {
  if (item.entityType === "player") {
    return (
      [
        item.dateOfBirth
          ? `${en ? "Born" : "เกิด"} ${new Date(item.dateOfBirth).toLocaleDateString(en ? "en-GB" : "th-TH", { timeZone: "UTC" })}`
          : null,
        playerContext({ recentSquad: item.recentSquad }, en),
      ]
        .filter(Boolean)
        .join(" · ") || (en ? "Player" : "นักเตะ")
    );
  }
  return [
    teamContext(item, en),
    item.shortCode ?? (item.founded ? `${en ? "Founded" : "ก่อตั้ง"} ${item.founded}` : "Team"),
  ]
    .filter(Boolean)
    .join(" · ");
}

function configureClient() {
  return configureGoalBrowserApi({ optionalAuth: true });
}

function isPlayerProfile(profile: EntityProfile): profile is FootballPlayerProfile {
  return "player" in profile;
}

export function AiComparePanel({
  initialDraft,
  initialHasMore = false,
  initialItems = emptyCatalogItems,
  initialSource,
  initialMessage,
}: {
  initialDraft?: ComparisonRoute & { left: ProfileState; right: ProfileState };
  initialHasMore?: boolean;
  initialItems?: FootballComparisonOptionsResponseDataItem[];
  initialSource?: FootballComparisonOptionsResponse["source"];
  initialMessage?: string | null;
}) {
  const initialPlayers = useMemo(
    () => initialItems.filter((item): item is ComparableItem => item.entityType === "player"),
    [initialItems],
  );
  const [language, setLanguage] = useState<OutputLanguage>(initialDraft?.language ?? "th");
  const en = language === "en";
  const messages = aiMessages[language];
  const [entityType, setEntityType] = useState<EntityType>(initialDraft?.entityType ?? "player");
  const [left, setLeft] = useState<ComparableItem | null>(() =>
    profileOption(initialDraft?.left ?? null),
  );
  const [right, setRight] = useState<ComparableItem | null>(() =>
    profileOption(initialDraft?.right ?? null),
  );
  const [leftProfile, setLeftProfile] = useState<ProfileState>(initialDraft?.left ?? null);
  const [rightProfile, setRightProfile] = useState<ProfileState>(initialDraft?.right ?? null);
  const [waiting, setWaiting] = useState<{ left?: number; right?: number }>(() => ({
    left: initialDraft?.left === "error" ? initialDraft.leftId : undefined,
    right: initialDraft?.right === "error" ? initialDraft.rightId : undefined,
  }));
  const [userId, setUserId] = useState<string | null>(null);
  const signedIn = Boolean(userId);
  const [quota, setQuota] = useState<number | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const [comparison, setComparison] = useState<AiComparisonResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { requesting, reserve, cancel } = useAiReservation();
  const selectionVersion = useRef(0);
  const profiles = useRef<{ left?: AbortController; right?: AbortController }>({});
  const initialCatalog =
    entityType === "player"
      ? { initialHasMore, initialItems: initialPlayers, initialSource, initialMessage }
      : { initialHasMore: false, initialItems: emptyCatalogItems };

  useEffect(() => {
    const supabase = configureClient();
    const current = profiles.current;
    let owner: string | undefined;
    const stop =
      supabase &&
      watchBrowserOwner(supabase, (_event, session) => {
        setUserId(session?.user.id ?? null);
        if (!session || owner !== session.user.id) {
          if (!session) saveComparison();
          if (owner || (!session && _event !== "INITIAL_SESSION")) {
            setWaiting({});
            if (session) saveComparison();
            current.left?.abort();
            current.right?.abort();
            setLeft(null);
            setRight(null);
            setLeftProfile(null);
            setRightProfile(null);
          }
          owner = session?.user.id;
          setQuota(null);
          setTimedOut(false);
          selectionVersion.current += 1;
          setComparison(null);
          setComparisonId(null);
          cancel();
          setError(null);
        }
      });
    return () => {
      selectionVersion.current += 1;
      stop?.();
      current.left?.abort();
      current.right?.abort();
    };
  }, [cancel]);

  const loadProfile = useCallback(
    async (
      side: "left" | "right",
      item: Pick<ComparableItem, "entityType" | "id">,
      restore = false,
      previous?: EntityProfile,
    ) => {
      profiles.current[side]?.abort();
      const controller = new AbortController();
      profiles.current[side] = controller;
      const { signal } = controller;
      const update = side === "left" ? setLeftProfile : setRightProfile;
      update(previous ? { ...previous, refreshing: true } : null);
      try {
        configureClient();
        const profile =
          item.entityType === "player"
            ? await getFootballPlayer(item.id, { signal })
            : await getFootballTeam(item.id, { signal });
        if (signal.aborted) return;
        const option = profileOption(profile);
        if (!option || option.id !== item.id || option.entityType !== item.entityType) {
          update(previous ?? "error");
          return;
        }
        if (restore) {
          const select = side === "left" ? setLeft : setRight;
          select(option);
          setWaiting((current) => ({ ...current, [side]: undefined }));
        }
        update(profile);
      } catch {
        if (!signal.aborted) update(previous ?? "error");
      }
    },
    [],
  );

  useEffect(() => {
    if (!comparisonId || timedOut || !userId) return;
    const version = selectionVersion.current;
    const selection = left && right ? { leftId: left.id, rightId: right.id, entityType } : null;
    return pollAiResult(
      async (signal) =>
        getAiComparison(comparisonId, await memberRequest(userId, configureClient(), signal)),
      (value) => {
        if (version !== selectionVersion.current) return;
        setComparisonId(null);
        if (
          value.comparisonId !== comparisonId ||
          value.language !== language ||
          (selection &&
            (value.leftId !== selection.leftId ||
              value.rightId !== selection.rightId ||
              value.entityType !== selection.entityType))
        ) {
          saveComparison();
          setComparison(null);
          setQuota(null);
          setError(
            en
              ? "This result does not match your selections. Choose the profiles again."
              : "ผลเปรียบเทียบไม่ตรงกับรายการที่เลือก กรุณาเลือกใหม่",
          );
          return;
        }
        if (!selection) {
          setEntityType(value.entityType);
          setWaiting({ left: value.leftId, right: value.rightId });
          void loadProfile("left", { entityType: value.entityType, id: value.leftId }, true);
          void loadProfile("right", { entityType: value.entityType, id: value.rightId }, true);
        }
        if (value.status === "completed") {
          setComparison(value);
          setError(null);
        } else {
          setQuota(null);
          setError(
            value.failureReason === "service_unavailable"
              ? messages.unavailable
              : en
                ? "AI could not compare these profiles. Try again."
                : "AI ไม่สามารถสร้างผลเปรียบเทียบจากข้อมูลชุดนี้ได้ กรุณาลองอีกครั้ง",
          );
        }
      },
      () => {
        if (version !== selectionVersion.current) return;
        setTimedOut(true);
        setQuota(null);
        setError(
          en ? messages.delayed : "ยังไม่ได้รับผลเปรียบเทียบ ตรวจสอบงานเดิมได้โดยไม่ใช้สิทธิ์เพิ่ม",
        );
      },
      (cause) => {
        if (version !== selectionVersion.current) return true;
        const expired = isSessionError(cause);
        if (!expired && !(cause instanceof ApiRequestError && cause.status === 404)) return false;
        setComparisonId(null);
        setComparison(null);
        setQuota(null);
        saveComparison();
        if (expired) setUserId(null);
        setError(
          expired
            ? messages.signInCompare
            : en
              ? "Comparison not found for this account. Start a new comparison."
              : "ไม่พบผลเปรียบเทียบสำหรับบัญชีนี้ กรุณาเริ่มเปรียบเทียบอีกครั้ง",
        );
        return true;
      },
    );
  }, [
    comparisonId,
    timedOut,
    userId,
    left,
    right,
    entityType,
    language,
    loadProfile,
    en,
    messages,
  ]);

  useEffect(() => {
    // A URL selection supersedes any pending login draft from an earlier build.
    if (initialDraft) {
      try {
        sessionStorage.removeItem(pendingComparisonKey);
      } catch {
        /* Storage is optional. */
      }
      return;
    }
    if (!userId || left || right) return;
    let canceled = false;
    void Promise.resolve().then(() => {
      if (canceled) return;
      try {
        const selection = pendingComparison(
          sessionStorage.getItem(pendingComparisonKey),
          Date.now(),
        );
        sessionStorage.removeItem(pendingComparisonKey);
        if (!selection) {
          const job = savedComparison(userId);
          if (job) {
            setLanguage(job.language);
            setComparisonId(job.comparisonId);
          }
          return;
        }
        saveComparison();
        setEntityType(selection.left?.entityType ?? selection.right!.entityType);
        setLanguage(selection.language);
        setLeft(selection.left);
        setRight(selection.right);
        if (selection.left) void loadProfile("left", selection.left);
        if (selection.right) void loadProfile("right", selection.right);
      } catch {
        // The user can select profiles manually if storage is unavailable.
      }
    });
    return () => {
      canceled = true;
    };
  }, [userId, left, right, loadProfile, initialDraft]);

  const resetRequest = () => {
    saveComparison();
    setQuota(null);
    setComparison(null);
    setComparisonId(null);
    setTimedOut(false);
    selectionVersion.current += 1;
    cancel();
    setError(null);
  };

  const selectEntity = (side: "left" | "right", item: ComparableItem | null) => {
    resetRequest();
    setWaiting((current) => ({ ...current, [side]: undefined }));
    if (side === "left") {
      setLeft(item);
      setLeftProfile(null);
    } else {
      setRight(item);
      setRightProfile(null);
    }
    if (item) void loadProfile(side, item);
    else profiles.current[side]?.abort();
  };

  const changeEntityType = (nextType: EntityType) => {
    profiles.current.left?.abort();
    profiles.current.right?.abort();
    setEntityType(nextType);
    setWaiting({});
    setLeft(null);
    setRight(null);
    setLeftProfile(null);
    setRightProfile(null);
    resetRequest();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (requesting || (comparisonId && !timedOut)) return;
    setError(null);
    if (timedOut && comparisonId) {
      setTimedOut(false);
      return;
    }
    if (!left || !right) {
      setError(
        en
          ? "Select both profiles."
          : `กรุณาเลือก${entityType === "player" ? "นักเตะ" : "ทีม"}ทั้งสองฝั่ง`,
      );
      return;
    }
    if (left.id === right.id) {
      setError(en ? "Choose two different profiles." : "ต้องเลือกข้อมูลสองฝั่งที่ต่างกัน");
      return;
    }
    if (!userId) {
      setError(en ? "Sign in to use AI Compare." : "กรุณาเข้าสู่ระบบก่อนใช้ AI Comparison");
      return;
    }

    setQuota(null);
    await reserve(
      async (signal) => {
        return requestAiComparison(
          {
            entityType,
            language,
            leftId: left.id,
            rightId: right.id,
          },
          await memberRequest(userId, configureClient(), signal),
        );
      },
      (queued) => {
        saveComparison(userId, queued.comparisonId, language);
        // On reload resume this reservation instead of reopening the public draft.
        if (initialDraft) {
          try {
            window.history.replaceState(null, "", "/compare");
          } catch {
            /* A restricted browser must still poll the accepted job. */
          }
        }
        setQuota(queued.quotaRemaining);
        setComparisonId(queued.comparisonId);
      },
      (requestError) => {
        if (requestError === reservationTimeout) {
          setError(messages.unknown);
          return;
        }
        const expired = isSessionError(requestError);
        if (expired || (requestError instanceof ApiRequestError && requestError.status === 404)) {
          setComparison(null);
          saveComparison();
        }
        if (expired) setUserId(null);
        setError(
          requestError instanceof ApiRequestError && requestError.status === 429
            ? messages.quota
            : expired
              ? messages.signInCompare
              : requestError instanceof ApiRequestError && requestError.status === 404
                ? en
                  ? "Profile not found. Choose another profile."
                  : "ไม่พบโปรไฟล์ที่เลือก กรุณาเลือกข้อมูลใหม่"
                : requestError instanceof ApiRequestError && requestError.status === 503
                  ? messages.unavailable
                  : en
                    ? "Could not submit the comparison. Check your selections and try again."
                    : "ส่งคำขอเปรียบเทียบไม่ได้ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง",
        );
      },
    );
  };

  const leftId = left?.id ?? waiting.left;
  const rightId = right?.id ?? waiting.right;
  const loginPath =
    leftId || rightId || en || entityType === "team"
      ? "/login?next=" +
        encodeURIComponent(comparisonHref({ entityType, leftId, rightId, language }))
      : "/login?next=/compare";
  const retryProfile = (side: "left" | "right", item: ComparableItem | null) => {
    const id = waiting[side];
    const profile = side === "left" ? leftProfile : rightProfile;
    if (item)
      void loadProfile(side, item, false, profile && profile !== "error" ? profile : undefined);
    else if (id) void loadProfile(side, { entityType, id }, true);
  };

  const result = signedIn ? (comparison?.result ?? null) : null;
  const isWorking = requesting || (comparisonId !== null && !timedOut);

  return (
    <main lang={language} className="min-h-screen bg-[#0d0e12]">
      <section className="border-b border-border bg-[#0d0e12]/95">
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 md:px-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <Badge className="mb-4 gap-2" variant="outline">
              <span
                className={`size-2 rounded-full ${isWorking ? "animate-pulse bg-primary" : "bg-primary"}`}
              />
              {isWorking ? "Engine Processing" : "Engine Ready"}
            </Badge>
            <h1 className="font-headline text-4xl leading-none tracking-[0.035em] uppercase sm:text-5xl">
              Matchup Engine
            </h1>
            <p className="sr-only">Player vs Player · Team vs Team</p>
          </div>
          <AiVerdict
            en={en}
            leftName={left ? itemName(left) : null}
            previousAt={isWorking || error ? comparison?.updatedAt : undefined}
            result={result}
            rightName={right ? itemName(right) : null}
            signedIn={signedIn}
          />
        </div>
      </section>

      <form
        className="mx-auto flex w-full max-w-[1440px] flex-col gap-8 px-4 py-8 md:px-8"
        onSubmit={submit}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-label text-xs font-bold tracking-[0.12em] text-muted-foreground uppercase">
            Compare mode:
          </span>
          <ToggleGroup
            aria-label={en ? "Comparison type" : "ประเภทการเปรียบเทียบ"}
            onValueChange={(value) => value && changeEntityType(value as EntityType)}
            type="single"
            value={entityType}
            variant="outline"
          >
            <ToggleGroupItem value="player">Player vs Player</ToggleGroupItem>
            <ToggleGroupItem value="team">Team vs Team</ToggleGroupItem>
          </ToggleGroup>
          <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
            <span className="text-sm text-muted-foreground">
              {en ? "Analysis language" : "ภาษาบทวิเคราะห์"}
            </span>
            <ToggleGroup
              aria-label={en ? "Analysis language" : "ภาษาบทวิเคราะห์"}
              onValueChange={(value) => {
                if ((value === "en" || value === "th") && value !== language) {
                  resetRequest();
                  setLanguage(value);
                }
              }}
              type="single"
              value={language}
              variant="outline"
            >
              <ToggleGroupItem aria-label="Thai analysis" value="th">
                ไทย
              </ToggleGroupItem>
              <ToggleGroupItem aria-label="English analysis" value="en">
                English
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>

        <section className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[1fr_4rem_1fr]">
          <ComparisonSide
            en={en}
            entityType={entityType}
            excludedId={rightId ?? null}
            {...initialCatalog}
            item={left}
            label="A"
            onSelect={(item) => selectEntity("left", item)}
          />

          <div className="flex items-center justify-center lg:flex-col">
            <span className="h-px flex-1 bg-border lg:h-auto lg:w-px" />
            <span className="goal-news-ai-glow grid size-12 shrink-0 place-items-center border border-border bg-surface-elevated font-headline text-2xl text-primary">
              VS
            </span>
            <span className="h-px flex-1 bg-border lg:h-auto lg:w-px" />
          </div>

          <ComparisonSide
            en={en}
            entityType={entityType}
            excludedId={leftId ?? null}
            {...initialCatalog}
            item={right}
            label="B"
            onSelect={(item) => selectEntity("right", item)}
          />
        </section>

        <div className="flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          {!signedIn ? (
            <Button asChild className="rounded-none" size="lg">
              <Link href={loginPath}>
                {en ? "Sign in to use AI Compare" : "เข้าสู่ระบบเพื่อใช้ AI Compare"}
              </Link>
            </Button>
          ) : (
            <Button
              className="rounded-none"
              disabled={isWorking || (!timedOut && (!left || !right))}
              size="lg"
              type="submit"
            >
              <ArrowRightLeft />
              {isWorking
                ? en
                  ? "Comparing…"
                  : "AI กำลังเปรียบเทียบ…"
                : timedOut
                  ? messages.recheck
                  : en
                    ? "Start comparison"
                    : "เริ่ม AI Comparison"}
            </Button>
          )}
          {signedIn && quota != null ? (
            <span role="status" className="text-center text-xs text-muted-foreground">
              {messages.remaining(quota)}
            </span>
          ) : null}
          {left && right ? (
            <span className="text-center font-label text-[0.65rem] tracking-[0.08em] text-muted-foreground uppercase">
              {en
                ? "Based on API-Football profiles and verified match data."
                : "ใช้โปรไฟล์ล่าสุดจาก API-Football และบริบทการแข่งขันที่ Goal ตรวจสอบแล้ว"}
            </span>
          ) : null}
        </div>

        {error ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription className="text-current">{error}</AlertDescription>
          </Alert>
        ) : null}

        <ComparisonDimensions en={en} result={result} />

        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <RecentContext
            en={en}
            item={left}
            profile={leftProfile}
            side="A"
            restoring={!!waiting.left}
            onRetry={() => retryProfile("left", left)}
          />
          <RecentContext
            en={en}
            item={right}
            profile={rightProfile}
            side="B"
            restoring={!!waiting.right}
            onRetry={() => retryProfile("right", right)}
          />
        </section>

        {result?.caveats.length ? (
          <p className="border-l-2 border-primary pl-4 text-xs leading-6 text-muted-foreground">
            <strong className="font-label text-primary uppercase">Data caveat:</strong>{" "}
            {result.caveats.join(" · ")}
          </p>
        ) : null}
      </form>
    </main>
  );
}

function AiVerdict({
  en,
  leftName,
  previousAt,
  result,
  rightName,
  signedIn,
}: {
  en: boolean;
  leftName: string | null;
  previousAt?: string;
  result: NonNullable<AiComparisonResponse["result"]> | null;
  rightName: string | null;
  signedIn: boolean;
}) {
  let message = en
    ? "Select two teams or players to compare their profiles and recent matches."
    : "เลือกข้อมูลสองฝั่ง แล้วให้ AI เปรียบเทียบจากโปรไฟล์และการแข่งขันที่ตรวจสอบได้";
  if (leftName && rightName && !signedIn) {
    message = en
      ? `Sign in to compare ${leftName} and ${rightName}.`
      : `พร้อมเปรียบเทียบ ${leftName} กับ ${rightName} หลังเข้าสู่ระบบ`;
  } else if (leftName && rightName) {
    message = en
      ? `Ready to compare ${leftName} and ${rightName}.`
      : `พร้อมวิเคราะห์ ${leftName} เทียบกับ ${rightName}`;
  }
  if (result) message = result.verdict;

  return (
    <Card className="goal-news-ai-glow relative w-full overflow-hidden bg-surface/70 backdrop-blur-xl lg:max-w-2xl">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-primary/10 to-transparent"
      />
      <CardContent className="relative flex gap-4 p-4">
        <BrainCircuit className="size-8 shrink-0 text-primary" />
        <div>
          <p className="font-label text-[0.65rem] font-bold tracking-[0.12em] text-primary uppercase">
            AI Verdict {result ? `· Confidence ${Math.round(result.confidence * 100)}%` : ""}
          </p>
          {result ? (
            <h2 className="mt-1 font-headline text-xl uppercase">{result.headline}</h2>
          ) : null}
          {result && previousAt ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {en ? "Previous comparison" : "ผลเปรียบเทียบก่อนหน้า"}{" "}
              <time dateTime={previousAt}>
                {new Date(previousAt).toLocaleString(en ? "en-GB" : "th-TH", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Asia/Bangkok",
                })}
              </time>
            </p>
          ) : null}
          <p className="mt-1 text-sm leading-6 text-foreground-warm">{message}</p>
        </div>
      </CardContent>
    </Card>
  );
}

type ComparisonSideProps = {
  en: boolean;
  entityType: EntityType;
  excludedId: number | null;
  initialHasMore: boolean;
  initialItems: ComparableItem[];
  initialSource?: FootballComparisonOptionsResponse["source"];
  initialMessage?: string | null;
  item: ComparableItem | null;
  label: "A" | "B";
  onSelect: (item: ComparableItem | null) => void;
};

function ComparisonSide(props: ComparisonSideProps) {
  const { entityType, item, label } = props;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <EntitySearch {...props} key={`${entityType}-${label}`} />
      <EntityProfileCard en={props.en} entityType={entityType} item={item} label={label} />
    </div>
  );
}

function EntitySearch({
  en,
  entityType,
  excludedId,
  initialHasMore,
  initialItems,
  initialSource,
  initialMessage,
  item,
  label,
  onSelect,
}: ComparisonSideProps) {
  const [input, setQuery] = useState("");
  const query = item ? itemName(item) : input;
  const [items, setItems] = useState(initialItems);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const source = useRef(initialSource);
  const [message, setMessage] = useState(initialMessage);
  const additionalPage = useRef<AbortController | null>(null);
  const normalized = query.trim();

  const acceptPage = useCallback(
    (result: FootballComparisonOptionsResponse) => {
      source.current = result.source ?? source.current;
      setMessage(
        result.message?.trim() ||
          (source.current === "saved" && normalized.length >= 3
            ? "แสดงผลจากข้อมูลที่บันทึกไว้"
            : null),
      );
      setHasMore(result.hasMore);
      setPage(result.page);
      setFailedPage(null);
    },
    [normalized],
  );

  useEffect(() => {
    if (!open || normalized.length === 1 || (!normalized && initialItems.length > 0)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setHasMore(false);
      configureClient();
      void listFootballComparisonOptions(
        { entityType, page: 1, perPage: 20, q: normalized || undefined, source: source.current },
        { signal: controller.signal },
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          setItems(
            result.data.filter(
              (candidate): candidate is ComparableItem => candidate.entityType === entityType,
            ),
          );
          acceptPage(result);
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailedPage(1);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [acceptPage, attempt, entityType, initialItems, open, normalized]);

  useEffect(
    () => () => {
      additionalPage.current?.abort();
      additionalPage.current = null;
    },
    [open, normalized],
  );

  const loadMore = useCallback(() => {
    if (!open || !hasMore || loading || additionalPage.current || normalized.length === 1) {
      return;
    }
    const controller = new AbortController();
    additionalPage.current = controller;
    setFailedPage(null);
    setLoadingMore(true);
    configureClient();
    void listFootballComparisonOptions(
      {
        entityType,
        page: page + 1,
        perPage: 20,
        q: normalized || undefined,
        source: source.current,
      },
      { signal: controller.signal },
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        const additions = result.data.filter(
          (candidate): candidate is ComparableItem => candidate.entityType === entityType,
        );
        setItems((current) => {
          const known = new Set(
            current.map((candidate) => `${candidate.entityType}-${candidate.id}`),
          );
          return [
            ...current,
            ...additions.filter(
              (candidate) => !known.has(`${candidate.entityType}-${candidate.id}`),
            ),
          ];
        });
        acceptPage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedPage(page + 1);
      })
      .finally(() => {
        if (additionalPage.current === controller) {
          additionalPage.current = null;
          setLoadingMore(false);
        }
      });
  }, [acceptPage, entityType, hasMore, loading, open, page, normalized]);

  const visibleItems = items.filter((candidate) => candidate.id !== excludedId);
  const entityLabel = entityType === "player" ? "Player" : "Team";

  return (
    <div className="relative z-20">
      <SearchCombobox
        aria-label={`${en ? "Search" : "ค้นหา"} ${entityLabel} ${label}`}
        autoComplete="off"
        className="h-16 border-0 border-b-2 border-border bg-surface-elevated focus-within:ring-0"
        emptyContent={catalogEmptyMessage(normalized, en)}
        getItemKey={(candidate) => `${candidate.entityType}-${candidate.id}`}
        getItemValue={(candidate) => `${itemName(candidate)} ${itemMeta(candidate, en)}`}
        hasMore={hasMore && !failedPage}
        footer={
          failedPage !== null && !loading ? (
            <div
              className="flex items-center justify-between gap-2 border-t border-border p-3 text-sm"
              role="alert"
            >
              {en ? "Could not load football data" : "โหลดข้อมูลฟุตบอลไม่สำเร็จ"}
              <Button
                aria-label={en ? `Retry options ${label}` : `ลองโหลดตัวเลือก ${label} อีกครั้ง`}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (failedPage > 1) loadMore();
                  else {
                    setFailedPage(null);
                    setLoading(true);
                    setAttempt((current) => current + 1);
                  }
                }}
              >
                {en ? "Retry" : "ลองใหม่"}
              </Button>
            </div>
          ) : message && !loading ? (
            <p className="border-t border-border p-3 text-sm text-muted-foreground" role="status">
              {catalogNotice(message, en)}
            </p>
          ) : undefined
        }
        inputClassName="font-headline text-xl sm:text-2xl"
        items={visibleItems}
        loading={loading}
        loadingMore={loadingMore}
        maxLength={80}
        onChange={(event) => {
          const nextQuery = event.target.value;
          if (nextQuery !== query) onSelect(null);
          setQuery(nextQuery);
          setOpen(true);
          if (nextQuery.trim() === normalized) return;
          const useInitial = !nextQuery.trim() && initialItems.length > 0;
          source.current = useInitial ? initialSource : undefined;
          setMessage(useInitial ? initialMessage : null);
          setLoading(!useInitial && nextQuery.trim().length !== 1);
          setLoadingMore(false);
          setItems([]);
          setFailedPage(null);
          setHasMore(false);
          if (useInitial) {
            setItems(initialItems);
            setHasMore(initialHasMore);
            setPage(1);
          }
        }}
        onFocus={() => {
          if (item && query !== input) {
            // Restored selections did not pass through onItemSelect.
            source.current = undefined;
            setMessage(null);
            setQuery(query);
            setItems([]);
            setHasMore(false);
            setLoading(normalized.length > 1);
          }
          setOpen(true);
        }}
        onItemSelect={(candidate) => {
          const selectedName = itemName(candidate);
          source.current = undefined;
          setMessage(null);
          setQuery(selectedName);
          setOpen(false);
          setLoading(false);
          setLoadingMore(false);
          setFailedPage(null);
          setHasMore(false);
          onSelect(candidate);
        }}
        onLoadMore={loadMore}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setLoadingMore(false);
        }}
        open={open}
        placeholder={
          entityType === "team"
            ? en
              ? "Search teams, e.g. Man Utd"
              : "ค้นหาทีม เช่น แมนยู หรือ Man Utd"
            : en
              ? "Search players, e.g. Messi"
              : "ค้นหานักเตะ เช่น เมสซี่ หรือ Messi"
        }
        renderItem={(candidate) => (
          <>
            <EntityAvatar item={candidate} small />
            <span className="min-w-0">
              <span className="block truncate font-headline text-lg uppercase">
                {itemName(candidate)}
              </span>
              <span className="block font-label text-[0.6rem] tracking-[0.08em] text-muted-foreground uppercase">
                {itemMeta(candidate, en)} · ID {candidate.id}
              </span>
            </span>
          </>
        )}
        statusContent={
          query.trim().length === 1 ? (
            en ? (
              "Enter at least 2 characters"
            ) : (
              "พิมพ์อย่างน้อย 2 ตัวอักษร"
            )
          ) : loading ? (
            <span className="font-label text-xs text-primary uppercase">Searching…</span>
          ) : failedPage === 1 ? (
            <span>{en ? "Options unavailable" : "ไม่สามารถแสดงตัวเลือกได้"}</span>
          ) : undefined
        }
        value={query}
      />
    </div>
  );
}

function EntityProfileCard({
  en,
  entityType,
  item,
  label,
}: {
  en: boolean;
  entityType: EntityType;
  item: ComparableItem | null;
  label: "A" | "B";
}) {
  return (
    <Card className="goal-scanline relative min-h-40 overflow-hidden bg-background">
      <CardContent className="flex min-h-40 items-center gap-4 p-4 sm:gap-5">
        {item ? (
          <EntityAvatar item={item} />
        ) : (
          <div className="size-24 shrink-0 border border-dashed border-border bg-surface" />
        )}
        <div className="min-w-0">
          <p className="font-label text-[0.65rem] tracking-[0.12em] text-primary uppercase">
            {entityType} {label}
          </p>
          <p className="mt-2 truncate font-headline text-3xl leading-none uppercase sm:text-4xl">
            {item ? (
              <Link
                href={footballHref(item.entityType, item.id, en)}
                prefetch={false}
                className="hover:text-primary hover:underline"
              >
                {itemName(item)}
              </Link>
            ) : (
              `Select ${entityType}`
            )}
          </p>
          {item ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge variant="outline">{itemMeta(item, en)}</Badge>
              <Badge variant="outline">ID {item.id}</Badge>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {en ? "Search the latest profiles" : "ค้นหาและเลือกจากข้อมูลล่าสุด"}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function EntityAvatar({ item, small = false }: { item: ComparableItem; small?: boolean }) {
  const name = itemName(item);
  return (
    <FootballEntityAvatar
      className={small ? "size-11" : "size-24"}
      imageClassName="object-cover grayscale transition hover:grayscale-0"
      imageUrl={item.imageUrl}
      name={name}
    />
  );
}

function ComparisonDimensions({
  en,
  result,
}: {
  en: boolean;
  result: NonNullable<AiComparisonResponse["result"]> | null;
}) {
  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="font-label text-xs tracking-[0.16em] text-muted-foreground">
          Evidence Dimensions Breakdown
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 sm:p-6">
        {result ? (
          <div className="space-y-3">
            {result.dimensions.map((dimension) => (
              <article
                className="grid gap-3 border-b border-border py-4 last:border-0 md:grid-cols-[1fr_9rem_1fr] md:items-center"
                key={dimension.name}
              >
                <div
                  className={`border-l-2 p-3 md:text-right ${dimension.edge === "left" ? "border-primary bg-primary/5" : "border-border bg-surface-elevated"}`}
                >
                  <p className="text-sm leading-6">{dimension.left}</p>
                </div>
                <div className="text-center">
                  <p className="font-headline text-lg tracking-[0.03em] uppercase text-muted-foreground">
                    {dimension.name}
                  </p>
                  <p className="mt-1 font-label text-[0.6rem] tracking-[0.1em] text-primary uppercase">
                    {dimension.edge === "even" ? "Even" : `${dimension.edge} edge`}
                  </p>
                </div>
                <div
                  className={`border-r-2 p-3 ${dimension.edge === "right" ? "border-primary bg-primary/5" : "border-border bg-surface-elevated"}`}
                >
                  <p className="text-sm leading-6">{dimension.right}</p>
                </div>
                <p className="text-sm leading-6 text-muted-foreground md:col-span-3 md:text-center">
                  {dimension.explanation}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <div className="grid min-h-40 place-items-center text-center">
            <div>
              <Activity className="mx-auto size-7 text-primary" />
              <p className="mt-3 font-headline text-2xl uppercase">
                Select two profiles to compare
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {en
                  ? "The comparison uses available match data. Missing metrics such as xG are left out."
                  : "ผลลัพธ์จะแสดงเฉพาะมิติที่ AI สรุปได้จากข้อมูลจริง ไม่สร้างคะแนน Pace หรือ xG เพิ่มเอง"}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RecentContext({
  en,
  restoring,
  item,
  onRetry,
  profile,
  side,
}: {
  en: boolean;
  item: ComparableItem | null;
  restoring: boolean;
  onRetry: () => void;
  profile: ProfileState;
  side: "A" | "B";
}) {
  const valid = profile && profile !== "error" ? profile : null;
  const recent = !valid
    ? []
    : isPlayerProfile(valid)
      ? valid.recentFixtures.slice(0, 5).map((fixture) => ({
          id: fixture.fixtureId,
          name: fixture.fixtureName,
          startsAt: fixture.startsAt,
          score: fixture.jerseyNumber == null ? null : "#" + fixture.jerseyNumber,
          stats: playerMatchStats(fixture, en),
        }))
      : recentTeamFixtures(valid.fixtures).map((fixture) => ({
          id: fixture.id,
          name: fixture.name,
          startsAt: fixture.startsAt,
          score: recentMatchScore(fixture, en),
          stats: null,
        }));
  return (
    <Card className="bg-surface-elevated">
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <div>
          <p className="font-label text-[0.6rem] tracking-[0.12em] text-primary uppercase">
            Side {side}
          </p>
          <h2 className="mt-1 font-label text-xs font-bold tracking-[0.12em] uppercase">
            Verified Recent Context
          </h2>
        </div>
        <CalendarDays className="size-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        {!item && !restoring ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {en ? "Choose a profile to see recent matches" : "เลือกข้อมูลเพื่อดูประวัติล่าสุด"}
          </p>
        ) : !profile ? (
          <p className="py-8 text-center text-sm text-muted-foreground" role="status">
            {en ? "Loading profile…" : "กำลังโหลดโปรไฟล์…"}
          </p>
        ) : profile === "error" || valid?.fixturesIncomplete ? (
          <div
            role={profile === "error" ? "alert" : "status"}
            className="flex items-center justify-between gap-3 text-sm"
          >
            {profile === "error"
              ? en
                ? "Could not load profile"
                : "โหลดโปรไฟล์ไม่สำเร็จ"
              : en
                ? "Some match data is unavailable"
                : "โหลดข้อมูลการแข่งขันได้ไม่ครบ"}
            <Button
              aria-label={en ? `Retry profile ${side}` : `ลองโหลดโปรไฟล์ ${side} อีกครั้ง`}
              disabled={valid?.refreshing}
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
            >
              {valid?.refreshing ? (en ? "Loading…" : "กำลังโหลด…") : en ? "Retry" : "ลองใหม่"}
            </Button>
          </div>
        ) : !recent.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {en ? "No recent matches" : "ยังไม่มีการแข่งขันล่าสุด"}
          </p>
        ) : null}
        {recent.length > 0 && (
          <div className="divide-y divide-border font-label text-xs">
            {recent.map((fixture) => (
              <Link
                className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 hover:text-primary"
                href={footballHref("match", fixture.id, en)}
                prefetch={false}
                key={fixture.id}
              >
                <time dateTime={fixture.startsAt}>
                  {new Intl.DateTimeFormat(en ? "en-GB" : "th-TH", {
                    day: "2-digit",
                    month: "short",
                    timeZone: defaultTimeZone,
                  }).format(new Date(fixture.startsAt))}
                </time>
                <span className="truncate">{fixture.name}</span>
                <span className="text-muted-foreground">{fixture.score}</span>
                {fixture.stats && (
                  <span className="col-span-2 col-start-2 font-body text-muted-foreground">
                    {fixture.stats}
                  </span>
                )}
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
