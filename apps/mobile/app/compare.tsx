import { catalogEmptyMessage, playerContext, teamContext } from "@goal-app/config";
import { semanticColors } from "@goal-app/design-tokens";
import {
  ApiRequestError,
  memberRequest,
  type FootballComparisonOptionsResponse,
  type FootballComparisonOptionsResponseDataItem,
} from "@goal-app/api-client";
import { Link, router, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { playerHref, teamHref } from "@/lib/football-links";
import { ScoreShell } from "@/components/score-shell";

import { CompareRecentContext } from "@/components/compare-recent-context";
import { NewsLanguagePicker as LanguagePicker } from "@/components/news-language-picker";
import { goalApi } from "@/lib/api";
import { comparisonRouteIds } from "@/lib/route-ids";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { useAuth } from "@/lib/auth/auth-context";

import { AiFeedback } from "@/components/ai-feedback";
import { aiTimestamp, useAiResult, useAiSubmission } from "@/lib/use-ai-result";
import { readLastComparison, saveLastComparison, type LastComparison } from "@/lib/last-comparison";

type ComparableItem = FootballComparisonOptionsResponseDataItem;

function itemName(item: ComparableItem): string {
  return item.entityType === "player" ? item.displayName : item.name;
}

function optionLabel(item: ComparableItem, en: boolean) {
  return item.entityType === "team"
    ? [item.name, teamContext(item, en)].filter(Boolean).join(" · ")
    : [item.displayName, playerContext(item, en)].filter(Boolean).join(" · ");
}

function EntitySearch({
  entityType,
  en,
  excludedId,
  restoring,
  label,
  onSelect,
  selected,
}: {
  entityType: "player" | "team";
  en: boolean;
  excludedId: number | null;
  restoring: boolean;
  label: string;
  onSelect: (item: ComparableItem | null) => void;
  selected: ComparableItem | null;
}) {
  const [query, setQuery] = useState(() => (selected ? itemName(selected) : ""));
  const [options, setOptions] = useState<ComparableItem[]>([]);
  const items = options.filter((candidate) => candidate.id !== excludedId);
  const kind = en ? entityType : entityType === "team" ? "ทีม" : "นักเตะ";
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const source = useRef<FootballComparisonOptionsResponse["source"]>(undefined);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const normalized = query.trim();
    if (normalized.length === 1 || selected || restoring) {
      setLoading(false);
      setOptions([]);
      setHasMore(false);
      setError(false);
      return;
    }
    setLoading(true);
    setError(false);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void goalApi
        .listFootballComparisonOptions(
          { entityType, page, perPage: 6, q: normalized || undefined, source: source.current },
          { signal: controller.signal },
        )
        .then((result) => {
          if (controller.signal.aborted) return;
          source.current = result.source ?? source.current;
          setMessage(
            result.message?.trim() ||
              (source.current === "saved" && normalized.length >= 3
                ? "แสดงผลจากข้อมูลที่บันทึกไว้"
                : null),
          );
          setHasMore(result.hasMore);
          setOptions(result.data.filter((candidate) => candidate.entityType === entityType));
        })
        .catch(() => !controller.signal.aborted && setError(true))
        .finally(() => !controller.signal.aborted && setLoading(false));
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [entityType, query, selected, restoring, page, attempt]);

  return (
    <View>
      <Text className="mb-2 font-label text-xs text-primary">
        {entityType.toUpperCase()} {label}
      </Text>
      <TextInput
        accessibilityLabel={(en ? "Search " : "ค้นหา") + kind + " " + label}
        autoCapitalize="none"
        className="border border-border bg-background px-4 py-4 font-body-thai text-foreground"
        maxLength={80}
        onChangeText={(value) => {
          if (value === (selected ? itemName(selected) : query)) return;
          source.current = undefined;
          setMessage(null);
          setQuery(value);
          setOptions([]);
          setPage(1);
          setHasMore(false);
          onSelect(null);
        }}
        placeholder={
          en
            ? "Search " + kind + "..."
            : entityType === "team"
              ? "ค้นหาทีม เช่น แมนยู"
              : "ค้นหานักเตะ เช่น เมสซี่"
        }
        placeholderTextColor={semanticColors.muted}
        value={selected ? itemName(selected) : query}
      />
      {restoring && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={(en ? "Clear side " : "ล้างฝั่ง ") + label}
          className="self-start py-3"
          onPress={() => onSelect(null)}
        >
          <Text className="font-body-thai text-primary">
            {en ? "Choose another " + kind : "เลือก" + kind + "ใหม่"}
          </Text>
        </Pressable>
      )}
      {loading ? <ActivityIndicator className="mt-3" color={semanticColors.primary} /> : null}
      {query.trim().length === 1 ? (
        <Text className="mt-2 font-body-thai text-xs text-muted">
          {en ? "Enter at least 2 characters" : "พิมพ์อย่างน้อย 2 ตัวอักษร"}
        </Text>
      ) : error ? (
        <Pressable accessibilityRole="button" onPress={() => setAttempt((value) => value + 1)}>
          <Text className="mt-2 font-body-thai text-xs text-destructive">
            {en ? "Search failed · Retry" : "ค้นหาไม่สำเร็จ · ลองใหม่"}
          </Text>
        </Pressable>
      ) : (
        <View className="border-x border-b border-border">
          {items.map((item) => (
            <Pressable
              accessibilityRole="button"
              className="flex-row items-center gap-3 border-t border-border bg-surface p-3"
              key={`${item.entityType}-${item.id}`}
              onPress={() => {
                onSelect(item);
                setQuery(itemName(item));
                setOptions([]);
              }}
            >
              {item.imageUrl ? (
                <Image className="h-9 w-9" resizeMode="contain" source={{ uri: item.imageUrl }} />
              ) : (
                <View className="h-9 w-9 items-center justify-center bg-background">
                  <Text className="font-label text-primary">{itemName(item).slice(0, 2)}</Text>
                </View>
              )}
              <Text className="flex-1 font-body-thai text-foreground">{optionLabel(item, en)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {!loading && !error && !selected && message ? (
        <Text className="mt-2 font-body-thai text-xs text-muted" accessibilityLiveRegion="polite">
          {en && source.current === "saved" ? "Showing saved results" : message}
        </Text>
      ) : null}
      {!restoring &&
        !loading &&
        !selected &&
        !error &&
        query.trim().length !== 1 &&
        !items.length && (
          <Text className="mt-2 font-body-thai text-muted">
            {query.trim()
              ? catalogEmptyMessage(query, en)
              : en
                ? "No other options on this page"
                : "ไม่มีตัวเลือกเพิ่มเติมในหน้านี้"}
          </Text>
        )}
      {!selected && (page > 1 || hasMore) && (
        <View className="flex-row justify-between">
          <Pressable
            accessibilityRole="button"
            disabled={loading || page === 1}
            onPress={() => {
              setOptions([]);
              setPage((value) => value - 1);
            }}
          >
            <Text className={page === 1 ? "p-2 text-muted" : "p-2 text-primary"}>
              {en ? "Previous" : "ก่อนหน้า"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={loading || error || !hasMore}
            onPress={() => {
              setOptions([]);
              setPage((value) => value + 1);
            }}
          >
            <Text className={hasMore && !error ? "p-2 text-primary" : "p-2 text-muted"}>
              {en ? "Next" : "ถัดไป"}
            </Text>
          </Pressable>
        </View>
      )}
      {selected ? (
        <Link
          className="mt-2 py-2 font-body-thai text-sm text-primary"
          href={
            selected.entityType === "team" ? teamHref(selected.id, en) : playerHref(selected.id, en)
          }
        >
          {en ? "Selected" : "เลือกแล้ว"} · {optionLabel(selected, en)} ·{" "}
          {en ? "View profile" : "ดูโปรไฟล์"} →
        </Link>
      ) : null}
    </View>
  );
}

export default function CompareScreen() {
  const params = useLocalSearchParams<{
    leftId?: string;
    rightId?: string;
    entityType?: string;
    language?: string;
  }>();
  const { entityType, language } = params;
  const draft = comparisonRouteIds(params);
  const type = entityType === "player" ? "player" : "team";
  const { session, loading } = useAuth();
  const owner = session?.user.id;
  const [saved, setSaved] = useState<LastComparison | null>(null);
  const [restored, setRestored] = useState<LastComparison | null>(null);
  useEffect(() => {
    if (loading) return;
    let active = true;
    setRestored(null);
    if (owner)
      void readLastComparison(owner).then((value) => {
        if (active) setSaved(value);
      });
    else setSaved(null);
    return () => {
      active = false;
    };
  }, [owner, loading]);
  const active =
    restored && restored.owner === owner && restored.left.entityType === type ? restored : null;
  return (
    <CompareForm
      key={JSON.stringify([type, active?.comparisonId, draft.leftId, draft.rightId])}
      draft={draft}
      entityType={type}
      en={language === "en"}
      restored={active}
      saved={saved?.owner === owner ? saved : null}
      onResume={(job) => {
        setRestored(job);
        router.setParams({ entityType: job.left.entityType, language: job.language });
      }}
      onSave={setSaved}
    />
  );
}

// Drafts contain only public IDs. Never overwrite an explicit choice or an active job
// when its recent matches arrive or the profile is refreshed.
function useComparisonSide(initial?: ComparableItem | string) {
  const [selection, select] = useState<ComparableItem | string | null>(initial ?? null);
  const restore = useCallback((item: ComparableItem) => {
    select((current) => (current === String(item.id) ? item : current));
  }, []);
  const restoring = typeof selection === "string";
  return {
    item: restoring ? null : selection,
    id: restoring ? Number(selection) : selection?.id,
    restoring,
    restore,
    select,
  };
}

function CompareForm({
  draft,
  entityType,
  en,
  restored,
  saved,
  onResume,
  onSave,
}: {
  entityType: "team" | "player";
  en: boolean;
  draft: ReturnType<typeof comparisonRouteIds>;
  restored: LastComparison | null;
  saved: LastComparison | null;
  onResume: (job: LastComparison) => void;
  onSave: (job: LastComparison | null) => void;
}) {
  const { session, loading } = useAuth();
  const a = useComparisonSide(restored?.left ?? draft.leftId);
  const b = useComparisonSide(restored?.right ?? draft.rightId);
  const { item: left, id: leftId } = a;
  const { item: right, id: rightId } = b;
  return (
    <ScoreShell active="/compare" en={en}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="px-4 pb-10 pt-5">
        <View className="flex-row items-center justify-between border-b border-border pb-4">
          <View>
            <Text className="font-label text-xs tracking-[2px] text-primary">
              GOAL INTELLIGENCE
            </Text>
            <Text className="mt-2 font-headline text-4xl text-foreground">AI Compare</Text>
          </View>
        </View>

        <View className="mt-5">
          <LanguagePicker
            language={en ? "en" : "th"}
            onChange={(language) => router.setParams({ language })}
          />
        </View>
        <Text className="mt-4 font-body-thai text-sm leading-6 text-muted">
          {en
            ? "Compare teams or players using recent match data."
            : "เปรียบเทียบทีมกับทีมหรือนักเตะกับนักเตะจากข้อมูลการแข่งขันล่าสุด"}
        </Text>
        {saved && !leftId && !rightId && (
          <Pressable
            accessibilityRole="button"
            className="mt-4 py-3"
            onPress={() => onResume(saved)}
          >
            <Text className="font-body-thai text-primary">
              {en ? "Resume last comparison" : "ดูผลเปรียบเทียบครั้งล่าสุด"} ·{" "}
              {itemName(saved.left)} vs {itemName(saved.right)} · {saved.language.toUpperCase()}
            </Text>
          </Pressable>
        )}
        <View className="mt-5 gap-4 border border-border bg-surface p-5">
          <View className="flex-row gap-2">
            {(["team", "player"] as const).map((type) => (
              <Pressable
                className={
                  entityType === type
                    ? "flex-1 bg-primary px-4 py-3"
                    : "flex-1 border border-border px-4 py-3"
                }
                key={type}
                accessibilityRole="tab"
                accessibilityState={{ selected: entityType === type }}
                onPress={() => {
                  if (type !== entityType)
                    router.setParams({ entityType: type, leftId: undefined, rightId: undefined });
                }}
              >
                <Text
                  className={
                    entityType === type
                      ? "text-center font-label text-primary-foreground"
                      : "text-center font-label text-muted"
                  }
                >
                  {type === "team" ? "TEAM" : "PLAYER"}
                </Text>
              </Pressable>
            ))}
          </View>
          <View className="gap-4">
            <EntitySearch
              entityType={entityType}
              en={en}
              excludedId={rightId ?? null}
              restoring={a.restoring}
              label="A"
              onSelect={a.select}
              selected={left}
            />
            <EntitySearch
              entityType={entityType}
              en={en}
              excludedId={leftId ?? null}
              restoring={b.restoring}
              label="B"
              onSelect={b.select}
              selected={right}
            />
          </View>
        </View>
        {loading ? (
          <ActivityIndicator className="mt-4" color={semanticColors.primary} />
        ) : session ? (
          <ComparisonRequest
            key={JSON.stringify([session.user.id, left?.id, right?.id, en])}
            owner={session.user.id}
            onSave={onSave}
            resumedId={
              restored &&
              restored.language === (en ? "en" : "th") &&
              left?.id === restored.left.id &&
              right?.id === restored.right.id
                ? restored.comparisonId
                : null
            }
            entityType={entityType}
            en={en}
            left={left}
            right={right}
          />
        ) : (
          <Link
            asChild
            href={{
              pathname: "/auth",
              params: { ...comparisonRouteIds({ leftId, rightId }), ...(en && { language: "en" }) },
            }}
          >
            <Pressable className="mt-6 items-center bg-primary px-5 py-4">
              <Text className="font-label text-primary-foreground">
                {en ? "Sign in to use AI Compare" : "เข้าสู่ระบบเพื่อใช้ AI Compare"}
              </Text>
            </Pressable>
          </Link>
        )}
        {leftId != null && (
          <CompareRecentContext
            key={"A:" + leftId}
            side="A"
            id={leftId}
            entityType={entityType}
            name={left ? itemName(left) : null}
            onRestore={a.restore}
            en={en}
          />
        )}
        {rightId != null && (
          <CompareRecentContext
            key={"B:" + rightId}
            side="B"
            id={rightId}
            entityType={entityType}
            name={right ? itemName(right) : null}
            onRestore={b.restore}
            en={en}
          />
        )}
      </ScrollView>
    </ScoreShell>
  );
}

// Keep public selections across login, but private results belong to one user and pair.
function ComparisonRequest({
  entityType,
  en,
  left,
  right,
  owner,
  resumedId,
  onSave,
}: {
  entityType: "team" | "player";
  en: boolean;
  left: ComparableItem | null;
  right: ComparableItem | null;
  owner: string;
  resumedId: string | null;
  onSave: (job: LastComparison | null) => void;
}) {
  const [comparisonId, setComparisonId] = useState(resumedId);
  const [error, setError] = useState<string | null>(null);
  const language = en ? "en" : "th";
  const read = useMemo(
    () =>
      comparisonId && left && right
        ? async (signal: AbortSignal) => {
            const result = await goalApi.getAiComparison(
              comparisonId,
              await memberRequest(owner, getSupabaseClient(), signal),
            );
            if (
              result.comparisonId !== comparisonId ||
              result.entityType !== entityType ||
              result.language !== language ||
              result.leftId !== left.id ||
              result.rightId !== right.id
            )
              throw new ApiRequestError("Comparison not found", 404);
            return result;
          }
        : null,
    [comparisonId, entityType, left, right, language, owner],
  );
  const ai = useAiResult(read);
  const post = useAiSubmission(ai.issue);
  const busy = post.submitting || ai.pending;
  const issue = busy
    ? null
    : post.issue === "missing"
      ? "profile-missing"
      : (post.issue ?? ai.issue);
  const expired = ai.issue === "expired" || post.issue === "expired";
  const comparison = expired ? null : ai.lastCompleted;
  useEffect(() => {
    if ((!expired && ai.issue !== "missing") || !comparisonId) return;
    onSave(null);
    void readLastComparison(owner, comparisonId);
  }, [ai.issue, comparisonId, owner, onSave, expired]);

  const submit = () => {
    if (busy) return;
    setError(null);
    if (!left || !right) {
      setError(
        en
          ? "Select both sides from the search results."
          : "กรุณาเลือกข้อมูลทั้งสองฝั่งจากผลการค้นหา",
      );
      return;
    }
    if (left.id === right.id) {
      setError(en ? "Choose different profiles." : "ต้องเลือกสองฝั่งที่ต่างกัน");
      return;
    }
    void post.submit(
      async (signal) =>
        goalApi.requestAiComparison(
          { entityType, language, leftId: left.id, rightId: right.id },
          await memberRequest(owner, getSupabaseClient(), signal),
        ),
      (queued) => {
        const saved = {
          owner,
          comparisonId: queued.comparisonId,
          language,
          left,
          right,
        } satisfies LastComparison;
        saveLastComparison(saved);
        onSave(saved);
        setComparisonId(queued.comparisonId);
        ai.refresh();
      },
    );
  };

  return (
    <>
      {!expired && (
        <Pressable
          accessibilityRole="button"
          className="mt-5 items-center bg-primary px-5 py-4 disabled:opacity-50"
          disabled={busy}
          onPress={submit}
        >
          <Text className="font-label text-primary-foreground">
            {busy ? (en ? "Comparing…" : "AI กำลังเปรียบเทียบ…") : "COMPARE"}
          </Text>
        </Pressable>
      )}
      {error && <Text className="mt-4 font-body-thai text-sm text-destructive">{error}</Text>}
      <AiFeedback en={en} issue={issue} quota={post.quota} retry={ai.refresh} />
      {left && right && comparison?.result && (
        <View className="mt-6 gap-4">
          <Text className="font-body-thai text-xs text-muted">
            {busy || issue
              ? en
                ? "Previous result"
                : "ผลก่อนหน้า"
              : en
                ? "Updated"
                : "อัปเดตเมื่อ"}{" "}
            · {aiTimestamp(comparison.updatedAt, en)}
          </Text>
          <View className="rounded-md bg-surface p-5">
            <Text className="font-label text-xs text-primary">
              CONFIDENCE {Math.round(comparison.result.confidence * 100)}%
            </Text>
            <Text className="mt-2 font-headline-thai text-3xl text-foreground">
              {comparison.result.headline}
            </Text>
            <Text className="mt-3 font-body-thai text-sm leading-6 text-foreground-warm">
              {comparison.result.verdict}
            </Text>
          </View>
          {comparison.result.dimensions.map((dimension) => (
            <View className="rounded-md border border-border p-5" key={dimension.name}>
              <Text className="font-label text-primary">{dimension.name}</Text>
              <Text className="mt-2 font-body-thai text-sm text-foreground">
                {itemName(left)} · {dimension.left}
              </Text>
              <Text className="mt-1 font-body-thai text-sm text-foreground">
                {itemName(right)} · {dimension.right}
              </Text>
              <Text className="mt-3 font-body-thai text-xs leading-5 text-muted">
                {dimension.explanation}
              </Text>
            </View>
          ))}
          {comparison.result.caveats.map((note, index) => (
            <Text className="font-body-thai text-sm text-muted" key={index}>
              {en ? "Caveat" : "ข้อจำกัด"} · {note}
            </Text>
          ))}
        </View>
      )}
    </>
  );
}
