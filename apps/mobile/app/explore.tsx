import type {
  FootballCatalogResponse,
  FootballCatalogResponseDataItem,
} from "@goal-app/api-client";
import { StatusBar } from "expo-status-bar";
import { Link, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { goalApi } from "@/lib/api";

const filters = [
  ["ทั้งหมด", "league,team,player"],
  ["ลีก", "league"],
  ["ทีม", "team"],
  ["นักเตะ", "player"],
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

function itemDetails(item: CatalogItem) {
  if (item.entityType === "player")
    return item.dateOfBirth ? "เกิดปี " + item.dateOfBirth.slice(0, 4) : null;
  return [
    item.shortCode,
    item.entityType === "league" ? item.type : item.founded ? "ก่อตั้ง " + item.founded : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function CatalogCard({ item }: { item: CatalogItem }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const name = item.entityType === "player" ? item.displayName : item.name;
  const detail = itemDetails(item);
  const href =
    item.entityType === "league"
      ? { pathname: "/league/[leagueId]" as const, params: { leagueId: item.id } }
      : item.entityType === "team"
        ? { pathname: "/team/[teamId]" as const, params: { teamId: item.id } }
        : { pathname: "/player/[playerId]" as const, params: { playerId: item.id } };
  return (
    <Link asChild href={href}>
      <Pressable className="mb-3 flex-row items-center gap-4 rounded-[24px] border border-border bg-surface p-5">
        <View className="h-12 w-12 items-center justify-center rounded-full bg-background">
          {item.imageUrl && failedImage !== item.imageUrl ? (
            <Image
              accessibilityLabel={"รูป " + name}
              className="h-12 w-12 rounded-xl"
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
  const { q, types } = useLocalSearchParams<{ q?: string; types?: string }>();
  const initialQuery = typeof q === "string" && q.length <= 80 ? q : "";
  const initialTypes = filters.find(([, value]) => types === value)?.[1] ?? filters[0][1];
  return (
    <Catalog
      key={initialTypes + ":" + initialQuery}
      initialQuery={initialQuery}
      initialTypes={initialTypes}
    />
  );
}

function Catalog({ initialQuery, initialTypes }: { initialQuery: string; initialTypes: string }) {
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
    ?.map((type) => filters.find(([, value]) => value === type)?.[0])
    .join(", ");
  const partial = Boolean(result?.message || unavailable);
  const busy = status === "loading" || status === "more";
  const header = (
    <View className="mb-7">
      <View className="flex-row items-center justify-between border-b border-border pb-4">
        <Link href="/" className="font-headline text-2xl text-foreground">
          GOAL
        </Link>
        <Text className="font-label text-xs tracking-[2px] text-accent">EXPLORE</Text>
      </View>
      <Text className="mt-8 font-label text-xs tracking-[3px] text-accent">FOOTBALL DISCOVERY</Text>
      <Text className="mt-2 font-headline text-5xl text-foreground">EXPLORE</Text>
      <Text className="mt-3 font-body-thai leading-6 text-[#D9CFAC]">
        ค้นหาลีก สโมสร และนักเตะจากข้อมูล API-Football
      </Text>
      <TextInput
        accessibilityLabel="ค้นหาลีก ทีม หรือนักเตะ"
        autoCapitalize="none"
        className="mt-6 rounded-2xl border border-border bg-surface px-5 py-4 font-body-thai text-base text-foreground"
        maxLength={80}
        onChangeText={setQuery}
        placeholder="เช่น Premier League, Liverpool"
        placeholderTextColor="#8A8474"
        returnKeyType="search"
        value={query}
      />
      <View className="mt-3 flex-row flex-wrap gap-2">
        {filters.map(([label, value]) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: types === value }}
            className={
              types === value
                ? "rounded-full bg-primary px-4 py-2"
                : "rounded-full border border-border bg-surface px-4 py-2"
            }
            key={value}
            onPress={() => setTypes(value)}
          >
            <Text
              className={
                types === value ? "font-label text-sm text-black" : "font-label text-sm text-muted"
              }
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      {normalized.length === 1 ? (
        <Text className="mt-7 rounded-2xl border border-border bg-surface p-5 font-body-thai text-muted">
          พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา
        </Text>
      ) : status === "loading" ? (
        <ActivityIndicator className="mt-14" color="#FFD700" />
      ) : status === "error" || partial ? (
        <View className="mt-7 gap-2 rounded-[24px] border border-primary/50 bg-surface p-5">
          {status === "error" && (
            <Text className="text-center font-headline-thai text-xl text-foreground">
              {result ? "อัปเดตข้อมูลไม่สำเร็จ" : "ค้นหาข้อมูลไม่ได้"}
            </Text>
          )}
          {result?.message ? (
            <Text className="font-body-thai text-muted">{result.message}</Text>
          ) : null}
          {unavailable ? (
            <Text className="font-body-thai text-muted">โหลดข้อมูลไม่ได้ครบ · {unavailable}</Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            className="p-2"
            onPress={() => void load()}
          >
            <Text className="text-center font-body-thai text-primary">ลองใหม่</Text>
          </Pressable>
        </View>
      ) : result && !result.data.length && !result.nextCursor ? (
        <Text className="mt-7 rounded-2xl border border-border bg-surface p-5 font-body-thai text-muted">
          {normalized ? "ไม่พบข้อมูลที่ตรงกับคำค้นหา" : "ยังไม่มีข้อมูลในหมวดนี้"}
        </Text>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-background">
      <StatusBar style="light" />
      <FlatList
        contentContainerClassName="px-5 pb-10 pt-4"
        keyboardShouldPersistTaps="handled"
        data={result?.data ?? []}
        keyExtractor={itemKey}
        renderItem={({ item }) => <CatalogCard item={item} />}
        ListHeaderComponent={header}
        ListFooterComponent={
          result?.nextCursor ? (
            <Pressable
              accessibilityRole="button"
              className="mt-2 rounded-2xl border border-border bg-surface p-4"
              disabled={busy}
              onPress={() => void load(result.nextCursor ?? undefined)}
            >
              <Text className="text-center font-body-thai text-primary">
                {status === "moreError"
                  ? "โหลดเพิ่มเติมไม่ได้ · ลองใหม่"
                  : status === "more"
                    ? "กำลังโหลด…"
                    : "โหลดเพิ่มเติม"}
              </Text>
            </Pressable>
          ) : null
        }
      />
    </SafeAreaView>
  );
}
