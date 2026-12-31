import { catalogEmptyMessage, catalogNotice, teamContext } from "@goal-app/config";
import { semanticColors } from "@goal-app/design-tokens";
import type {
  FootballCatalogResponse,
  FootballCatalogResponseDataItem,
} from "@goal-app/api-client";
import { leagueHref, playerHref, teamHref } from "@/lib/football-links";
import { ScoreShell } from "@/components/score-shell";
import { Link, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, Text, TextInput, View } from "react-native";

import { goalApi } from "@/lib/api";

const filters = [
  ["ทั้งหมด", "league,team,player", "All"],
  ["ลีก", "league", "Leagues"],
  ["ทีม", "team", "Teams"],
  ["นักเตะ", "player", "Players"],
] as const;

type CatalogItem = FootballCatalogResponseDataItem;
const itemKey = (item: CatalogItem) => item.entityType + ":" + item.id;

function appendPage(previous: FootballCatalogResponse | null, page: FootballCatalogResponse) {
  const items = new Map((previous?.data ?? []).map((item) => [itemKey(item), item]));
  for (const item of page.data) items.set(itemKey(item), item);
  return {
    ...page,
    data: [...items.values()],
    message: page.message || previous?.message,
    unavailableTypes: [
      ...new Set([...(previous?.unavailableTypes ?? []), ...(page.unavailableTypes ?? [])]),
    ],
  };
}

function itemDetails(item: CatalogItem, en: boolean) {
  if (item.entityType === "player")
    return item.dateOfBirth ? (en ? "Born " : "เกิดปี ") + item.dateOfBirth.slice(0, 4) : null;
  return [
    item.entityType === "team" ? teamContext(item, en) : item.country,
    item.shortCode,
    item.entityType === "league"
      ? item.type
      : item.founded
        ? (en ? "Founded " : "ก่อตั้ง ") + item.founded
        : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function CatalogCard({ en, item }: { en: boolean; item: CatalogItem }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const name = item.entityType === "player" ? item.displayName : item.name;
  const detail = itemDetails(item, en);
  const href =
    item.entityType === "league"
      ? leagueHref(item.id, en)
      : item.entityType === "team"
        ? teamHref(item.id, en)
        : playerHref(item.id, en);
  return (
    <Link asChild href={href}>
      <Pressable className="mb-3 flex-row items-center gap-4 rounded-lg border border-border bg-surface p-5">
        <View className="h-12 w-12 items-center justify-center rounded-full bg-background">
          {item.imageUrl && failedImage !== item.imageUrl ? (
            <Image
              accessibilityLabel={(en ? "Image of " : "รูป ") + name}
              className="h-12 w-12 rounded-sm"
              resizeMode="contain"
              source={{ uri: item.imageUrl }}
              onError={() => setFailedImage(item.imageUrl)}
            />
          ) : (
            <Text className="font-headline text-xl text-primary">
              {name.slice(0, 2).toUpperCase()}
            </Text>
          )}
        </View>
        <View className="flex-1">
          <Text className="font-headline-thai text-xl text-foreground" numberOfLines={2}>
            {name}
          </Text>
          <Text className="mt-1 font-label text-xs uppercase text-muted">{item.entityType}</Text>
          {detail ? <Text className="mt-1 font-body-thai text-xs text-muted">{detail}</Text> : null}
        </View>
      </Pressable>
    </Link>
  );
}

export default function ExploreScreen() {
  const { q, types, language } = useLocalSearchParams<{
    language?: string;
    q?: string;
    types?: string;
  }>();
  const initialQuery = typeof q === "string" && q.length <= 80 ? q : "";
  const initialTypes = filters.find(([, value]) => types === value)?.[1] ?? filters[0][1];
  return (
    <Catalog
      key={initialTypes + ":" + initialQuery}
      en={language === "en"}
      initialQuery={initialQuery}
      initialTypes={initialTypes}
    />
  );
}

function Catalog({
  en,
  initialQuery,
  initialTypes,
}: {
  en: boolean;
  initialQuery: string;
  initialTypes: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [types, setTypes] = useState(initialTypes);
  const [result, setResult] = useState<FootballCatalogResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "more" | "ready" | "error" | "moreError">(
    "loading",
  );
  const request = useRef<AbortController | null>(null);
  const normalized = query.trim();

  const load = useCallback(
    async (cursor?: string) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setStatus(cursor ? "more" : "loading");
      try {
        const page = await goalApi.exploreFootballCatalog(
          { limit: 30, q: normalized || undefined, types, ...(cursor ? { cursor } : {}) },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setResult((previous) => appendPage(cursor ? previous : null, page));
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus(cursor ? "moreError" : "error");
      }
    },
    [normalized, types],
  );

  useEffect(() => {
    setResult(null);
    setStatus("loading");
    if (normalized.length === 1) return;
    const timer = setTimeout(() => void load(), 300);
    return () => {
      request.current?.abort();
      clearTimeout(timer);
    };
  }, [load, normalized]);

  const unavailable = result?.unavailableTypes
    ?.map((type) => filters.find(([, value]) => value === type)?.[en ? 2 : 0])
    .join(", ");
  const partial = Boolean(result?.message || unavailable);
  const busy = status === "loading" || status === "more";
  const header = (
    <View className="mb-7">
      <Text className="font-label text-xs tracking-[2px] text-primary">FOOTBALL DISCOVERY</Text>
      <Text className="mt-2 font-headline text-4xl text-foreground">EXPLORE</Text>
      <TextInput
        accessibilityLabel={en ? "Search leagues, teams or players" : "ค้นหาลีก ทีม หรือนักเตะ"}
        autoCapitalize="none"
        className="mt-6 rounded-md border border-border bg-surface px-5 py-4 font-body-thai text-base text-foreground"
        maxLength={80}
        onChangeText={setQuery}
        placeholder={en ? "Try Premier League England or MUFC" : "เช่น แมนยู เมสซี่ หรือไทยลีก"}
        placeholderTextColor={semanticColors.muted}
        returnKeyType="search"
        value={query}
      />
      <View className="mt-3 flex-row flex-wrap gap-2">
        {filters.map(([label, value, english]) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: types === value }}
            className={
              types === value ? "bg-primary px-3 py-3" : "border border-border bg-surface px-3 py-3"
            }
            key={value}
            onPress={() => setTypes(value)}
          >
            <Text
              className={
                types === value
                  ? "font-label text-sm text-primary-foreground"
                  : "font-label text-sm text-muted"
              }
            >
              {en ? english : label}
            </Text>
          </Pressable>
        ))}
      </View>

      {normalized.length === 1 ? (
        <Text className="mt-7 rounded-md border border-border bg-surface p-5 font-body-thai text-muted">
          {en ? "Enter at least two characters" : "พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา"}
        </Text>
      ) : status === "loading" ? (
        <ActivityIndicator className="mt-14" color={semanticColors.primary} />
      ) : status === "error" || partial ? (
        <View className="mt-7 gap-2 rounded-lg border border-primary/50 bg-surface p-5">
          {status === "error" && (
            <Text className="text-center font-headline-thai text-xl text-foreground">
              {result
                ? en
                  ? "Could not refresh results"
                  : "อัปเดตข้อมูลไม่สำเร็จ"
                : en
                  ? "Search is unavailable"
                  : "ค้นหาข้อมูลไม่ได้"}
            </Text>
          )}
          {result?.message ? (
            <Text className="font-body-thai text-muted">{catalogNotice(result.message, en)}</Text>
          ) : null}
          {unavailable ? (
            <Text className="font-body-thai text-muted">
              {en ? "Some results are unavailable" : "โหลดข้อมูลไม่ได้ครบ"} · {unavailable}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            className="p-2"
            onPress={() => void load()}
          >
            <Text className="text-center font-body-thai text-primary">
              {en ? "Retry" : "ลองใหม่"}
            </Text>
          </Pressable>
        </View>
      ) : result && !result.data.length && !result.nextCursor ? (
        <Text className="mt-7 rounded-md border border-border bg-surface p-5 font-body-thai text-muted">
          {normalized
            ? catalogEmptyMessage(normalized, en)
            : en
              ? "No results in this category yet"
              : "ยังไม่มีข้อมูลในหมวดนี้"}
        </Text>
      ) : null}
    </View>
  );

  return (
    <ScoreShell active="/explore" en={en}>
      <FlatList
        contentContainerClassName="px-4 pb-10 pt-5"
        keyboardShouldPersistTaps="handled"
        data={result?.data ?? []}
        keyExtractor={itemKey}
        renderItem={({ item }) => <CatalogCard en={en} item={item} />}
        ListHeaderComponent={header}
        ListFooterComponent={
          result?.nextCursor ? (
            <Pressable
              accessibilityRole="button"
              className="mt-2 rounded-md border border-border bg-surface p-4"
              disabled={busy}
              onPress={() => void load(result.nextCursor ?? undefined)}
            >
              <Text className="text-center font-body-thai text-primary">
                {status === "moreError"
                  ? en
                    ? "Could not load more · Retry"
                    : "โหลดเพิ่มเติมไม่ได้ · ลองใหม่"
                  : status === "more"
                    ? en
                      ? "Loading…"
                      : "กำลังโหลด…"
                    : en
                      ? "Load more"
                      : "โหลดเพิ่มเติม"}
              </Text>
            </Pressable>
          ) : null
        }
      />
    </ScoreShell>
  );
}
