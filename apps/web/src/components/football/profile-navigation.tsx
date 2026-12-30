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
      <Link href={`/explore${catalogQuery(query, types)}`} prefetch={false}>
        <ArrowLeft aria-hidden="true" /> Explore
      </Link>
    </Button>
  );
}

export function FixturesIncomplete() {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <div
      className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground"
      role="status"
    >
      โหลดข้อมูลการแข่งขันได้ไม่ครบ
      <Button
        disabled={pending}
        variant="outline"
        size="sm"
        onClick={() => startTransition(() => router.refresh())}
      >
        {pending ? "กำลังโหลด…" : "ลองใหม่"}
      </Button>
    </div>
  );
}
