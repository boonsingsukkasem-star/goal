"use client";

import { ArrowLeft } from "iconoir-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { catalogFilters, catalogQuery } from "@/app/explore/catalog-route";
import { Button } from "@/components/ui/button";

export function ExploreReturn() {
  const params = useSearchParams();
  const { query, types } = catalogFilters(params?.get("q"), params?.get("types"));
  return (
    <Button asChild className="-ml-3 text-xs" variant="ghost">
      <Link
        href={`/explore${catalogQuery(query, types, params?.get("language") === "en")}`}
        prefetch={false}
      >
        <ArrowLeft aria-hidden="true" /> Explore
      </Link>
    </Button>
  );
}

export function RetryStandings({ en }: { en: boolean }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <Button
      className="mb-3"
      disabled={pending}
      variant="outline"
      size="sm"
      onClick={() => startTransition(() => router.refresh())}
    >
      {pending
        ? en
          ? "Loading…"
          : "กำลังโหลด…"
        : en
          ? "Retry standings"
          : "ลองโหลดตารางคะแนนอีกครั้ง"}
    </Button>
  );
}

export function FixturesIncomplete({ en = false }: { en?: boolean }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <div
      className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground"
      role="status"
    >
      {en ? "Some matches could not be loaded." : "โหลดข้อมูลการแข่งขันได้ไม่ครบ"}
      <Button
        disabled={pending}
        variant="outline"
        size="sm"
        onClick={() => startTransition(() => router.refresh())}
      >
        {pending ? (en ? "Loading…" : "กำลังโหลด…") : en ? "Retry" : "ลองใหม่"}
      </Button>
    </div>
  );
}
