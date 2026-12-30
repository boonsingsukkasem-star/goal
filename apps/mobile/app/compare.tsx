import {
  ApiRequestError,
  type FootballComparisonOptionsResponse,
  type FootballComparisonOptionsResponseDataItem,
} from "@goal-app/api-client";
import { Link, router, useLocalSearchParams } from "expo-router";
import { useMemo, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CompareRecentContext } from "@/components/compare-recent-context";
import { NewsLanguagePicker as LanguagePicker } from "@/components/news-language-picker";
import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";

import { useAiResult } from "@/lib/use-ai-result";

type ComparableItem = FootballComparisonOptionsResponseDataItem;

function itemName(item: ComparableItem): string {
  return item.entityType === "player" ? item.displayName : item.name;
}

function EntitySearch({
  entityType,
  en,
  excludedId,
  label,
  onSelect,
  selected,
}: {
  entityType: "player" | "team";
  en: boolean;
  excludedId: number | null;
  label: string;
  onSelect: (item: ComparableItem | null) => void;
  selected: ComparableItem | null;
}) {
  const [query, setQuery] = useState("");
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
    if (normalized.length === 1 || selected) {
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
  }, [entityType, query, selected, page, attempt]);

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
          if (value === query) return;
          source.current = undefined;
          setMessage(null);
          setQuery(value);
          setOptions([]);
          setPage(1);
          setHasMore(false);
          onSelect(null);
        }}
        placeholder={(en ? "Search " : "ค้นหา") + kind + "..."}
        placeholderTextColor="#8B877A"
        value={query}
      />
      {loading ? <ActivityIndicator className="mt-3" color="#FFD700" /> : null}
      {query.trim().length === 1 ? (
        <Text className="mt-2 font-body-thai text-xs text-muted">
          {en ? "Enter at least 2 characters" : "พิมพ์อย่างน้อย 2 ตัวอักษร"}
        </Text>
      ) : error ? (
        <Pressable accessibilityRole="button" onPress={() => setAttempt((value) => value + 1)}>
          <Text className="mt-2 font-body-thai text-xs text-[#FF5D73]">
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
              <Text className="flex-1 font-body-thai text-foreground">{itemName(item)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {!loading && !error && !selected && message ? (
        <Text className="mt-2 font-body-thai text-xs text-muted" accessibilityLiveRegion="polite">
          {en && source.current === "saved" ? "Showing saved results" : message}
        </Text>
      ) : null}
      {!loading && !selected && !error && query.trim().length !== 1 && !items.length && (
        <Text className="mt-2 font-body-thai text-muted">
          {query.trim()
            ? en
              ? "No matching results"
              : "ไม่พบข้อมูลที่ตรงกับคำค้นหา"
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
            selected.entityType === "team"
              ? { pathname: "/team/[teamId]", params: { teamId: selected.id } }
              : { pathname: "/player/[playerId]", params: { playerId: selected.id } }
          }
        >
          {en ? "Selected" : "เลือกแล้ว"} · {itemName(selected)} ·{" "}
          {en ? "View profile" : "ดูโปรไฟล์"} →
        </Link>
      ) : null}
    </View>
  );
}

export default function CompareScreen() {
  const { entityType, language } = useLocalSearchParams<{
    entityType?: string;
    language?: string;
  }>();
  const type = entityType === "player" ? "player" : "team";
  return <CompareForm key={type} entityType={type} en={language === "en"} />;
}

function CompareForm({ entityType, en }: { entityType: "team" | "player"; en: boolean }) {
  const { session, loading } = useAuth();
  const [left, setLeft] = useState<ComparableItem | null>(null);
  const [right, setRight] = useState<ComparableItem | null>(null);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="px-5 pb-12 pt-4">
        <View className="flex-row items-center justify-between border-b border-border pb-4">
          <View>
            <Text className="font-label text-xs tracking-[2px] text-accent">GOAL INTELLIGENCE</Text>
            <Text className="font-headline text-4xl text-foreground">AI Compare</Text>
          </View>
          <Link href="/">
            <Text className="font-label text-primary">HOME</Text>
          </Link>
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
        <View className="mt-5 gap-4 rounded-[28px] border border-accent/40 bg-surface p-5">
          <View className="flex-row gap-2">
            {(["team", "player"] as const).map((type) => (
              <Pressable
                className={
                  entityType === type
                    ? "flex-1 rounded-full bg-accent px-4 py-3"
                    : "flex-1 rounded-full border border-border px-4 py-3"
                }
                key={type}
                accessibilityRole="tab"
                accessibilityState={{ selected: entityType === type }}
                onPress={() => {
                  if (type !== entityType) router.setParams({ entityType: type });
                }}
              >
                <Text
                  className={
                    entityType === type
                      ? "text-center font-label text-black"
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
              excludedId={right?.id ?? null}
              label="A"
              onSelect={setLeft}
              selected={left}
            />
            <EntitySearch
              entityType={entityType}
              en={en}
              excludedId={left?.id ?? null}
              label="B"
              onSelect={setRight}
              selected={right}
            />
          </View>
        </View>
        {loading ? (
          <ActivityIndicator className="mt-4" color="#FFD700" />
        ) : session ? (
          <ComparisonRequest
            key={JSON.stringify([session.user.id, left?.id, right?.id, en])}
            entityType={entityType}
            en={en}
            left={left}
            right={right}
          />
        ) : (
          <Link asChild href="/auth">
            <Pressable className="mt-6 items-center rounded-full bg-accent px-5 py-4">
              <Text className="font-label text-black">
                {en ? "Sign in to use AI Compare" : "เข้าสู่ระบบเพื่อใช้ AI Compare"}
              </Text>
            </Pressable>
          </Link>
        )}
        {left && <CompareRecentContext key={"A:" + left.id} side="A" item={left} en={en} />}
        {right && <CompareRecentContext key={"B:" + right.id} side="B" item={right} en={en} />}
      </ScrollView>
    </SafeAreaView>
  );
}

// Keep public selections across login, but private results belong to one user and pair.
function ComparisonRequest({
  entityType,
  en,
  left,
  right,
}: {
  entityType: "team" | "player";
  en: boolean;
  left: ComparableItem | null;
  right: ComparableItem | null;
}) {
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useMemo(
    () => (comparisonId ? () => goalApi.getAiComparison(comparisonId) : null),
    [comparisonId],
  );
  const ai = useAiResult(read);
  const comparison = ai.result?.comparisonId === comparisonId ? ai.result : null;
  const busy = submitting || ai.pending;
  const submit = async () => {
    if (busy) return;
    setComparisonId(null);
    setExpired(false);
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
    try {
      setSubmitting(true);
      const queued = await goalApi.requestAiComparison({
        entityType,
        language: en ? "en" : "th",
        leftId: left.id,
        rightId: right.id,
      });
      setComparisonId(queued.comparisonId);
      ai.refresh();
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 401) {
        setExpired(true);
        return;
      }
      setError(
        requestError instanceof ApiRequestError && requestError.status === 429
          ? en
            ? "Today's AI quota has been used."
            : "ใช้สิทธิ์ AI ครบสำหรับวันนี้แล้ว"
          : requestError instanceof ApiRequestError && requestError.status === 503
            ? en
              ? "AI is temporarily unavailable. You can still check recent matches below."
              : "AI ไม่พร้อมใช้งานชั่วคราว ดูประวัติการแข่งขันด้านล่างได้"
            : en
              ? "Could not request a comparison. Please try again."
              : "ส่งคำขอเปรียบเทียบไม่ได้ กรุณาลองใหม่",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        className="mt-5 items-center rounded-full bg-accent px-5 py-4 disabled:opacity-50"
        disabled={busy}
        onPress={submit}
      >
        <Text className="font-label text-black">
          {busy ? (en ? "Comparing…" : "AI กำลังเปรียบเทียบ…") : "COMPARE"}
        </Text>
      </Pressable>
      {expired && (
        <Link className="mt-4 py-3 font-body-thai text-primary" href="/auth">
          {en ? "Session expired · Sign in again" : "เซสชันหมดอายุ · เข้าสู่ระบบใหม่"}
        </Link>
      )}
      {error && <Text className="mt-4 font-body-thai text-sm text-[#FF5D73]">{error}</Text>}
      {comparisonId &&
        ai.error &&
        (comparison?.status === "failed" ? (
          <Text className="mt-4 font-body-thai text-primary">
            {en ? "AI comparison failed. Try a new request." : ai.error}
          </Text>
        ) : (
          <Pressable accessibilityRole="button" disabled={busy} onPress={ai.refresh}>
            <Text className="mt-4 font-body-thai text-primary">
              {en
                ? "Comparison not available yet · Check again"
                : ai.error + " · ตรวจสอบผลอีกครั้ง"}
            </Text>
          </Pressable>
        ))}
      {!busy &&
        !error &&
        !ai.error &&
        left &&
        right &&
        comparison?.status === "completed" &&
        comparison.result && (
          <View className="mt-6 gap-4">
            <View className="rounded-2xl bg-surface p-5">
              <Text className="font-label text-xs text-accent">
                CONFIDENCE {Math.round(comparison.result.confidence * 100)}%
              </Text>
              <Text className="mt-2 font-headline-thai text-3xl text-foreground">
                {comparison.result.headline}
              </Text>
              <Text className="mt-3 font-body-thai text-sm leading-6 text-[#D9CFAC]">
                {comparison.result.verdict}
              </Text>
            </View>
            {comparison.result.dimensions.map((dimension) => (
              <View className="rounded-2xl border border-border p-5" key={dimension.name}>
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
