import {
  ApiRequestError,
  type FootballComparisonOptionsResponseDataItem,
} from "@goal-app/api-client";
import { Link } from "expo-router";
import { useMemo, useEffect, useState } from "react";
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

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";

import { useAiResult } from "@/lib/use-ai-result";

type ComparableItem = FootballComparisonOptionsResponseDataItem;

function itemName(item: ComparableItem): string {
  return item.entityType === "player" ? item.displayName : item.name;
}

function EntitySearch({
  entityType,
  excludedId,
  label,
  onSelect,
  selected,
}: {
  entityType: "player" | "team";
  excludedId: number | null;
  label: string;
  onSelect: (item: ComparableItem | null) => void;
  selected: ComparableItem | null;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ComparableItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const normalized = query.trim();
    if (normalized.length === 1 || selected) {
      setLoading(false);
      setItems([]);
      setHasMore(false);
      setError(false);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      void goalApi
        .listFootballComparisonOptions({ entityType, page, perPage: 6, q: normalized || undefined })
        .then((result) => {
          if (!active) return;
          setHasMore(result.hasMore);
          setItems(
            result.data.filter(
              (candidate): candidate is ComparableItem =>
                candidate.entityType === entityType && candidate.id !== excludedId,
            ),
          );
          setError(false);
        })
        .catch(() => active && setError(true))
        .finally(() => active && setLoading(false));
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [entityType, excludedId, query, selected, page, attempt]);

  return (
    <View>
      <Text className="mb-2 font-label text-xs text-primary">{label}</Text>
      <TextInput
        accessibilityLabel={`ค้นหา${entityType === "team" ? "ทีม" : "นักเตะ"}${label}`}
        autoCapitalize="none"
        className="border border-border bg-background px-4 py-4 font-body-thai text-foreground"
        maxLength={80}
        onChangeText={(value) => {
          setQuery(value);
          setItems([]);
          setPage(1);
          setHasMore(false);
          onSelect(null);
        }}
        placeholder={`ค้นหา${entityType === "team" ? "ทีม" : "นักเตะ"}...`}
        placeholderTextColor="#8B877A"
        value={query}
      />
      {loading ? <ActivityIndicator className="mt-3" color="#FFD700" /> : null}
      {query.trim().length === 1 ? (
        <Text className="mt-2 font-body-thai text-xs text-muted">พิมพ์อย่างน้อย 2 ตัวอักษร</Text>
      ) : error ? (
        <Pressable onPress={() => setAttempt((value) => value + 1)}>
          <Text className="mt-2 font-body-thai text-xs text-[#FF5D73]">
            ค้นหาไม่สำเร็จ · ลองใหม่
          </Text>
        </Pressable>
      ) : (
        <View className="border-x border-b border-border">
          {items.map((item) => (
            <Pressable
              className="flex-row items-center gap-3 border-t border-border bg-surface p-3"
              key={`${item.entityType}-${item.id}`}
              onPress={() => {
                onSelect(item);
                setQuery(itemName(item));
                setItems([]);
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
      {!loading && !selected && !error && query.trim().length > 1 && !items.length && (
        <Text className="mt-2 font-body-thai text-muted">ไม่พบข้อมูลที่ตรงกับคำค้นหา</Text>
      )}
      {!selected && (page > 1 || hasMore) && (
        <View className="flex-row justify-between">
          <Pressable
            disabled={loading || page === 1}
            onPress={() => {
              setItems([]);
              setPage((value) => value - 1);
            }}
          >
            <Text className={page === 1 ? "p-2 text-muted" : "p-2 text-primary"}>ก่อนหน้า</Text>
          </Pressable>
          <Pressable
            disabled={loading || !hasMore}
            onPress={() => {
              setItems([]);
              setPage((value) => value + 1);
            }}
          >
            <Text className={hasMore ? "p-2 text-primary" : "p-2 text-muted"}>ถัดไป</Text>
          </Pressable>
        </View>
      )}
      {selected ? (
        <Text className="mt-2 font-body-thai text-xs text-muted">
          เลือกแล้ว: {itemName(selected)} · ID {selected.id}
        </Text>
      ) : null}
    </View>
  );
}

export default function CompareScreen() {
  const { session } = useAuth();
  return <CompareForm key={session?.user.id} signedIn={Boolean(session)} />;
}

function CompareForm({ signedIn }: { signedIn: boolean }) {
  const [entityType, setEntityType] = useState<"team" | "player">("team");
  const [left, setLeft] = useState<ComparableItem | null>(null);
  const [right, setRight] = useState<ComparableItem | null>(null);
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useMemo(
    () => (comparisonId ? () => goalApi.getAiComparison(comparisonId) : null),
    [comparisonId],
  );
  const ai = useAiResult(read);
  const comparison = ai.result?.comparisonId === comparisonId ? ai.result : null;
  const busy = submitting || ai.pending;
  const reset = () => {
    setComparisonId(null);
    setError(null);
  };

  const submit = async () => {
    setError(null);
    if (!left || !right) {
      setError("กรุณาเลือกข้อมูลทั้งสองฝั่งจากผลการค้นหา");
      return;
    }
    if (left.id === right.id) {
      setError("ต้องเลือกสองฝั่งที่ต่างกัน");
      return;
    }
    try {
      setSubmitting(true);
      const queued = await goalApi.requestAiComparison({
        entityType,
        language: "th",
        leftId: left.id,
        rightId: right.id,
      });
      setComparisonId(queued.comparisonId);
      ai.refresh();
    } catch (requestError) {
      setError(
        requestError instanceof ApiRequestError && requestError.status === 429
          ? "ใช้สิทธิ์ AI ครบสำหรับวันนี้แล้ว"
          : "ส่งคำขอเปรียบเทียบไม่ได้ กรุณาลองใหม่",
      );
    } finally {
      setSubmitting(false);
    }
  };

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

        <Text className="mt-7 font-body-thai text-sm leading-6 text-muted">
          เปรียบเทียบทีมกับทีมหรือนักเตะกับนักเตะจากข้อมูลการแข่งขันล่าสุด
        </Text>
        {signedIn ? (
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
                  disabled={submitting}
                  onPress={() => {
                    if (type === entityType) return;
                    reset();
                    setEntityType(type);
                    setLeft(null);
                    setRight(null);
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
            <View className="gap-4" pointerEvents={submitting ? "none" : "auto"}>
              <EntitySearch
                key={"left-" + entityType}
                entityType={entityType}
                excludedId={right?.id ?? null}
                label="PLAYER / TEAM A"
                onSelect={(item) => {
                  reset();
                  setLeft(item);
                }}
                selected={left}
              />
              <EntitySearch
                key={"right-" + entityType}
                entityType={entityType}
                excludedId={left?.id ?? null}
                label="PLAYER / TEAM B"
                onSelect={(item) => {
                  reset();
                  setRight(item);
                }}
                selected={right}
              />
            </View>
            <Pressable
              className="items-center rounded-full bg-accent px-5 py-4 disabled:opacity-50"
              disabled={busy}
              onPress={submit}
            >
              <Text className="font-label text-black">
                {busy ? "AI กำลังเปรียบเทียบ…" : "COMPARE"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <Link asChild href="/auth">
            <Pressable className="mt-6 items-center rounded-full bg-accent px-5 py-4">
              <Text className="font-label text-black">เข้าสู่ระบบเพื่อใช้ AI Compare</Text>
            </Pressable>
          </Link>
        )}

        {error && <Text className="mt-4 font-body-thai text-sm text-[#FF5D73]">{error}</Text>}
        {comparisonId && ai.error && (
          <Pressable disabled={busy} onPress={ai.refresh}>
            <Text className="mt-4 font-body-thai text-primary">{ai.error} · ตรวจสอบผลอีกครั้ง</Text>
          </Pressable>
        )}
        {comparison?.result && (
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
                  LEFT: {dimension.left}
                </Text>
                <Text className="mt-1 font-body-thai text-sm text-foreground">
                  RIGHT: {dimension.right}
                </Text>
                <Text className="mt-3 font-body-thai text-xs leading-5 text-muted">
                  {dimension.explanation}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
