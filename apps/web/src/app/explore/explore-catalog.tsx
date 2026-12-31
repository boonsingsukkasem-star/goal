"use client";

import { catalogEmptyMessage, teamContext } from "@goal-app/config";
import {
  exploreFootballCatalog,
  type FootballCatalogResponse,
  type FootballCatalogResponseDataItem,
} from "@goal-app/api-client";
import {
  ArrowUpRight,
  UserCircle as CircleUserRound,
  Search,
  Shield,
  WarningTriangle as TriangleAlert,
  Trophy,
} from "iconoir-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FootballEntityAvatar, FootballEntityWatermark } from "@/components/football/entity-avatar";
import { SearchField } from "@/components/shared/search-field";
import { SectionHeading } from "@/components/shared/section-heading";
import { StatePanel } from "@/components/shared/state-panel";
import { UnderlineTabs } from "@/components/shared/underline-tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { configureGoalBrowserApi } from "@/lib/api-browser";
import {
  footballCatalogDetail as itemDetail,
  footballCatalogHref as itemHref,
  footballCatalogName as itemName,
} from "@/lib/football-catalog";

import { allTypes, catalogQuery } from "./catalog-route";

const filters = [
  { label: "All", value: allTypes },
  { label: "Leagues", value: "league" },
  { label: "Clubs", value: "team" },
  { label: "Players", value: "player" },
] as const;
const sourceMeta = (
  <span className="hidden font-label text-[0.65rem] tracking-[0.12em] text-muted-foreground uppercase sm:block">
    Source: API-Football
  </span>
);

function CatalogSectionAction({ label, onViewAll }: { label: string; onViewAll: () => void }) {
  return (
    <div className="flex items-center gap-3">
      {sourceMeta}
      <Button
        aria-label={`ดู${label}ทั้งหมด`}
        className="gap-1.5 text-[0.68rem]"
        onClick={onViewAll}
        size="sm"
        variant="link"
      >
        ดูทั้งหมด
        <ArrowUpRight aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  );
}

type CatalogItem = FootballCatalogResponseDataItem;
type CatalogType = CatalogItem["entityType"];
type LeagueItem = Extract<CatalogItem, { entityType: "league" }>;
type PlayerItem = Extract<CatalogItem, { entityType: "player" }>;
type TeamItem = Extract<CatalogItem, { entityType: "team" }>;

function CatalogMark({ item, size = "md" }: { item: CatalogItem; size?: "lg" | "md" }) {
  const name = itemName(item);
  const Icon =
    item.entityType === "league" ? Trophy : item.entityType === "team" ? Shield : CircleUserRound;
  return (
    <FootballEntityAvatar
      className={size === "lg" ? "size-16" : "size-12"}
      fallback={<Icon aria-hidden="true" className={size === "lg" ? "size-7" : "size-5"} />}
      imageUrl={item.imageUrl}
      name={name}
    />
  );
}

function LeagueCard({ item }: { item: LeagueItem }) {
  return (
    <Link
      href={itemHref(item)}
      className="min-w-0"
      prefetch={false}
      aria-label={`ดูข้อมูลลีก ${[item.name, item.country].filter(Boolean).join(" · ")}`}
    >
      <Card className="group relative flex h-full min-h-52 flex-col justify-between overflow-hidden bg-[#121317] p-5 [overflow-wrap:anywhere] transition-colors hover:border-primary">
        <div
          aria-hidden="true"
          className="absolute -top-16 -right-16 size-40 rounded-full bg-primary/8 blur-3xl"
        />
        <div className="relative flex items-start justify-between gap-4">
          <CatalogMark item={item} size="lg" />
          <span className="border border-border bg-surface px-2 py-1 font-label text-[0.62rem] tracking-[0.1em] text-muted-foreground uppercase">
            League
          </span>
        </div>
        <div className="relative mt-7">
          <p className="font-label text-[0.65rem] tracking-[0.12em] text-primary uppercase">
            {[item.country, item.shortCode ?? item.type ?? "League"].filter(Boolean).join(" · ")}
          </p>
          <div className="mt-1 flex items-end justify-between gap-3 font-headline text-2xl uppercase group-hover:text-primary">
            <span>{item.name}</span>
            <ArrowUpRight className="mb-1 size-5 shrink-0" />
          </div>
        </div>
      </Card>
    </Link>
  );
}

function TeamCard({ item }: { item: TeamItem }) {
  return (
    <Link
      href={itemHref(item)}
      className="min-w-0"
      prefetch={false}
      aria-label={`ดูข้อมูลสโมสร ${[item.name, teamContext(item, false)].filter(Boolean).join(" · ")}`}
    >
      <Card className="group relative flex h-full min-h-64 flex-col justify-between overflow-hidden bg-[#121317] p-6 [overflow-wrap:anywhere] transition-colors hover:border-primary">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 flex w-[46%] items-center justify-center overflow-hidden"
        >
          <FootballEntityWatermark imageUrl={item.imageUrl} />
        </div>
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-primary/7 via-transparent to-transparent"
        />
        <div className="relative flex items-start justify-between gap-4">
          <CatalogMark item={item} size="lg" />
          <span className="border border-border px-2 py-1 font-label text-[0.65rem] tracking-[0.1em] text-muted-foreground uppercase">
            {item.shortCode ?? "Club"}
          </span>
        </div>
        <div className="relative mt-8">
          <h3 className="font-headline text-3xl leading-tight uppercase">{item.name}</h3>
          <p className="mt-2 font-label text-[0.68rem] tracking-[0.1em] text-muted-foreground uppercase">
            {[
              teamContext(item, false),
              item.founded ? `Established ${item.founded}` : "Football club",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <Button asChild className="mt-5 w-full" variant="outline">
            <span>ดูข้อมูลสโมสร</span>
          </Button>
        </div>
      </Card>
    </Link>
  );
}

function PlayerCard({ item }: { item: PlayerItem }) {
  return (
    <Link
      href={itemHref(item)}
      className="min-w-0"
      prefetch={false}
      aria-label={`ดูข้อมูลนักเตะ ${item.displayName}`}
    >
      <Card className="group relative h-full overflow-hidden bg-[#121317] [overflow-wrap:anywhere] transition-colors hover:border-primary">
        <div
          aria-label={item.imageUrl ? `${item.displayName} portrait` : undefined}
          className="relative grid h-52 place-items-center bg-surface-elevated bg-cover bg-top bg-no-repeat grayscale transition group-hover:grayscale-0"
          role={item.imageUrl ? "img" : undefined}
          style={
            item.imageUrl ? { backgroundImage: `url(${JSON.stringify(item.imageUrl)})` } : undefined
          }
        >
          {!item.imageUrl && <CircleUserRound aria-hidden="true" className="size-20 text-border" />}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#121317] via-transparent to-transparent"
          />
        </div>
        <div className="relative -mt-9 p-5 pt-10">
          <p className="font-label text-[0.65rem] tracking-[0.12em] text-primary uppercase">
            Player profile
          </p>
          <h3 className="mt-1 font-headline text-3xl leading-tight uppercase">
            {item.displayName}
          </h3>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
            <p className="font-label text-[0.65rem] tracking-[0.09em] text-muted-foreground uppercase">
              {item.dateOfBirth ? `Born ${item.dateOfBirth.slice(0, 4)}` : "Player profile"}
            </p>
            <Button asChild size="sm">
              <span>ดูข้อมูล</span>
            </Button>
          </div>
        </div>
      </Card>
    </Link>
  );
}

function EmptySection({ label }: { label: string }) {
  return (
    <StatePanel
      description="ข้อมูลจะแสดงเมื่อ Football Catalog พร้อมใช้งาน"
      icon={Search}
      title={`ยังไม่มีข้อมูล${label}`}
    />
  );
}

function CatalogResultCard({ item, query }: { item: CatalogItem; query: string }) {
  const name = itemName(item);
  return (
    <Link href={itemHref(item) + query} prefetch={false} className="min-w-0">
      <Card className="group flex min-h-24 items-center gap-4 bg-[#121317] p-5 transition-colors hover:border-primary">
        <CatalogMark item={item} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-headline text-xl uppercase group-hover:text-primary">
            {name}
          </p>
          <p className="mt-1 [overflow-wrap:anywhere] font-label text-[0.65rem] tracking-[0.08em] text-muted-foreground uppercase">
            {item.entityType} · {itemDetail(item)}
          </p>
        </div>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
      </Card>
    </Link>
  );
}

const labels = { team: "สโมสร", player: "นักเตะ", league: "ลีก" };

function SearchResults({ query, types }: { query: string; types: string }) {
  const [page, setPage] = useState<FootballCatalogResponse | null>(null);
  const [pending, setPending] = useState(true);
  const [failure, setFailure] = useState<"first" | "more" | null>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setPending(true);
      setFailure(null);
      try {
        configureGoalBrowserApi({ optionalAuth: true });
        const result = await exploreFootballCatalog(
          { limit: 30, q: query || undefined, types, ...(cursor ? { cursor } : {}) },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setPage((previous) => {
          const combined = cursor && previous ? [...previous.data, ...result.data] : result.data;
          const unique = new Map(combined.map((item) => [`${item.entityType}:${item.id}`, item]));
          return {
            ...result,
            data: [...unique.values()],
            message: result.message ?? (cursor ? previous?.message : null),
          };
        });
      } catch {
        if (!controller.signal.aborted) setFailure(cursor ? "more" : "first");
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    },
    [query, types],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 300);
    return () => {
      window.clearTimeout(timer);
      request.current?.abort();
    };
  }, [load]);

  const unavailable = page?.unavailableTypes?.map((type) => labels[type]).join(" · ");
  const warning = [page?.message, unavailable ? `โหลดข้อมูลได้ไม่ครบ · ${unavailable}` : null]
    .filter(Boolean)
    .join(" · ");
  const filters = catalogQuery(query, types);
  return (
    <section aria-busy={pending} aria-live="polite" className="space-y-5">
      <SectionHeading action={sourceMeta}>ผลการค้นหา</SectionHeading>
      {!page && pending ? (
        <p role="status" className="py-6 text-sm text-muted-foreground">
          กำลังค้นหา…
        </p>
      ) : null}
      {!page && failure ? (
        <StatePanel
          action={
            <Button onClick={() => void load()} variant="outline">
              ลองใหม่
            </Button>
          }
          className="border-destructive/60"
          description="กรุณาเปลี่ยนคำค้นหาหรือลองใหม่อีกครั้ง"
          icon={TriangleAlert}
          title="ค้นหาข้อมูลไม่ได้ในขณะนี้"
        />
      ) : null}
      {page && (warning || failure === "first") ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm" role="status">
          <span>{failure === "first" ? "โหลดข้อมูลใหม่ไม่สำเร็จ กำลังแสดงผลเดิม" : warning}</span>
          <Button disabled={pending} onClick={() => void load()} variant="outline">
            {pending ? "กำลังโหลด…" : "ลองใหม่"}
          </Button>
        </div>
      ) : null}
      {page?.data.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {page.data.map((item) => (
            <CatalogResultCard item={item} key={`${item.entityType}-${item.id}`} query={filters} />
          ))}
        </div>
      ) : page && !warning && !page.nextCursor ? (
        <StatePanel
          icon={Search}
          title={catalogEmptyMessage(query)}
          description="ลองตรวจการสะกด หรือเลือกประเภทอื่น"
        />
      ) : null}
      {page?.nextCursor && (
        <div className="flex flex-col items-center gap-2">
          {failure === "more" && (
            <p role="alert" className="text-sm text-destructive">
              โหลดข้อมูลเพิ่มเติมไม่สำเร็จ
            </p>
          )}
          <Button
            disabled={pending}
            variant="outline"
            onClick={() => void load(page.nextCursor ?? undefined)}
          >
            {pending ? "กำลังโหลด…" : failure === "more" ? "ลองใหม่" : "โหลดเพิ่มเติม"}
          </Button>
        </div>
      )}
    </section>
  );
}

export function ExploreCatalog({
  initial,
  initialQuery = "",
  initialTypes = allTypes,
  initialError = false,
  failedTypes = [],
}: {
  initial: CatalogItem[];
  initialQuery?: string;
  initialTypes?: string;
  initialError?: boolean;
  failedTypes?: CatalogType[];
}) {
  const [recovered, setRecovered] = useState<Partial<Record<CatalogType, CatalogItem[]>>>({});
  const [retrying, setRetrying] = useState<Partial<Record<CatalogType, boolean>>>({});
  const [query, setQuery] = useState(initialQuery);
  const [types, setTypes] = useState(initialTypes);
  const normalizedQuery = query.trim();
  const defaultView = normalizedQuery.length === 0 && types === allTypes;
  const error = initialError && !Object.keys(recovered).length;
  function updateFilters(q: string, nextTypes: string) {
    setQuery(q);
    setTypes(nextTypes);
    window.history.replaceState(null, "", "/explore" + catalogQuery(q, nextTypes));
  }
  function changeType(type: string) {
    updateFilters(query, type);
  }

  async function retryCategory(type: CatalogType) {
    setRetrying((current) => ({ ...current, [type]: true }));
    try {
      configureGoalBrowserApi({ optionalAuth: true });
      const result = await exploreFootballCatalog({ limit: 12, types: type });
      if (!result.data.length && result.unavailableTypes?.includes(type)) return;
      setRecovered((current) => ({ ...current, [type]: result.data }));
    } catch {
      // Keep the failed section available for another attempt.
    } finally {
      setRetrying((current) => ({ ...current, [type]: false }));
    }
  }

  function emptyCategory(type: CatalogType, label: string) {
    if (!failedTypes.includes(type) || recovered[type]) return <EmptySection label={label} />;
    return (
      <StatePanel
        title={`โหลดข้อมูล${label}ไม่สำเร็จ`}
        description="กรุณาลองโหลดหมวดนี้อีกครั้ง"
        icon={TriangleAlert}
        action={
          <Button
            aria-label={`ลองโหลด${label}อีกครั้ง`}
            disabled={retrying[type]}
            onClick={() => void retryCategory(type)}
            variant="outline"
          >
            {retrying[type] ? "กำลังโหลด…" : "ลองใหม่"}
          </Button>
        }
      />
    );
  }

  const catalog = useMemo(
    () => [...initial, ...Object.values(recovered).flat()],
    [initial, recovered],
  );
  const leagues = useMemo(
    () => catalog.filter((item): item is LeagueItem => item.entityType === "league").slice(0, 3),
    [catalog],
  );
  const teams = useMemo(
    () => catalog.filter((item): item is TeamItem => item.entityType === "team").slice(0, 3),
    [catalog],
  );
  const players = useMemo(
    () => catalog.filter((item): item is PlayerItem => item.entityType === "player").slice(0, 3),
    [catalog],
  );

  return (
    <main className="goal-discovery-grid min-h-screen">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-14 px-4 py-10 md:px-8 md:py-16">
        <section aria-labelledby="discovery-title" className="flex flex-col gap-6">
          <div>
            <p className="font-label text-[0.68rem] tracking-[0.18em] text-primary uppercase">
              Football Discovery Hub
            </p>
            <h1
              className="mt-2 font-headline text-5xl leading-none uppercase sm:text-6xl md:text-7xl"
              id="discovery-title"
            >
              Search The Pitch
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
              ลองค้นหา แมนยู เมสซี่ หรือไทยลีก ถ้าลีกชื่อซ้ำให้เติมประเทศ เช่น Premier League
              England
            </p>
          </div>

          <SearchField
            aria-label="ค้นหาลีก สโมสร หรือนักเตะ"
            autoComplete="off"
            className="h-16 border-0 border-b-2 border-border bg-[#1a1b1f] focus-within:ring-0"
            inputClassName="text-base sm:text-lg"
            maxLength={80}
            onChange={(event) => updateFilters(event.target.value, types)}
            placeholder="ค้นหาลีก สโมสร หรือนักเตะ..."
            value={query}
          />

          <UnderlineTabs
            ariaLabel="ประเภทข้อมูล"
            itemClassName="max-sm:w-[4.4rem] max-sm:min-w-[4.4rem]"
            items={filters}
            onValueChange={changeType}
            value={types}
          />
        </section>

        {defaultView && error ? (
          <section aria-live="polite">
            <StatePanel
              action={
                <Button
                  disabled={Object.values(retrying).some(Boolean)}
                  onClick={() => void Promise.all(failedTypes.map(retryCategory))}
                  variant="outline"
                >
                  {Object.values(retrying).some(Boolean) ? "กำลังโหลด…" : "ลองใหม่"}
                </Button>
              }
              className="border-destructive/60"
              description="ระบบไม่สามารถโหลดลีก สโมสร และนักเตะจาก Football Catalog ได้"
              icon={TriangleAlert}
              title="เชื่อมต่อ Football Catalog ไม่สำเร็จ"
            />
          </section>
        ) : !defaultView ? (
          normalizedQuery.length === 1 ? (
            <Card role="status" className="border-dashed p-6 text-muted-foreground">
              พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา
            </Card>
          ) : (
            <SearchResults
              key={JSON.stringify([types, normalizedQuery])}
              query={normalizedQuery}
              types={types}
            />
          )
        ) : (
          <>
            <section className="space-y-5">
              <SectionHeading
                action={<CatalogSectionAction label="ลีก" onViewAll={() => changeType("league")} />}
              >
                รายการลีก
              </SectionHeading>
              {leagues.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-3">
                  {leagues.map((item) => (
                    <LeagueCard item={item} key={item.id} />
                  ))}
                </div>
              ) : (
                emptyCategory("league", "ลีก")
              )}
            </section>

            <section className="space-y-5">
              <SectionHeading
                action={<CatalogSectionAction label="สโมสร" onViewAll={() => changeType("team")} />}
              >
                รายการสโมสร
              </SectionHeading>
              {teams.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {teams.map((item) => (
                    <TeamCard item={item} key={item.id} />
                  ))}
                </div>
              ) : (
                emptyCategory("team", "สโมสร")
              )}
            </section>

            <section className="space-y-5 pb-4">
              <SectionHeading
                action={
                  <CatalogSectionAction label="นักเตะ" onViewAll={() => changeType("player")} />
                }
              >
                รายการนักเตะ
              </SectionHeading>
              {players.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-3">
                  {players.map((item) => (
                    <PlayerCard item={item} key={item.id} />
                  ))}
                </div>
              ) : (
                emptyCategory("player", "นักเตะ")
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
