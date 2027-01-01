"use client";

import {
  ApiRequestError,
  memberRead,
  memberRequest,
  addMyFavorite,
  listMyFavorites,
  removeMyFavorite,
} from "@goal-app/api-client";
import Link from "next/link";
import { useEffect, useState } from "react";

import type { CatalogFilters } from "@/app/explore/catalog-route";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { footballHref } from "@/lib/football-links";
import { Button } from "@/components/ui/button";
import { useCommunityUser } from "./use-community-user";

export function FavoriteButton({
  entityId,
  entityType,
  seasonId,
  filters,
  en = false,
}: {
  entityId: number;
  entityType: "league" | "player" | "team";
  seasonId?: number;
  filters?: CatalogFilters;
  en?: boolean;
}) {
  const userId = useCommunityUser();
  if (userId === null) {
    const target = footballHref(entityType, entityId, en, seasonId, filters);
    const next = target.includes("?") ? encodeURIComponent(target) : target;
    return (
      <Button asChild variant="outline">
        <Link href={`/login?next=${next}`}>
          {en ? "Sign in to add to favorites" : "เข้าสู่ระบบเพื่อเพิ่มรายการโปรด"}
        </Link>
      </Button>
    );
  }
  if (!userId)
    return (
      <Button disabled variant="outline">
        {en ? "Loading…" : "กำลังโหลด…"}
      </Button>
    );
  return (
    <FavoriteToggle
      key={`${userId}:${entityType}:${entityId}`}
      userId={userId}
      en={en}
      entityId={entityId}
      entityType={entityType}
    />
  );
}

function FavoriteToggle({
  userId,
  en,
  entityId,
  entityType,
}: {
  userId: string;
  en: boolean;
  entityId: number;
  entityType: "league" | "player" | "team";
}) {
  const [active, setActive] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void memberRead(signal, async (requestSignal) =>
      listMyFavorites(await memberRequest(userId, createSupabaseBrowserClient(), requestSignal)),
    )
      .then(({ data }) => {
        if (!signal.aborted)
          setActive(
            data.some(
              (favorite) => favorite.entityId === entityId && favorite.entityType === entityType,
            ),
          );
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [entityId, entityType, attempt, userId]);

  if (active === null)
    return (
      <Button
        disabled={!failed}
        onClick={() => {
          setFailed(false);
          setAttempt((value) => value + 1);
        }}
        type="button"
        variant="outline"
      >
        {failed
          ? en
            ? "Could not load favorites · Retry"
            : "โหลดรายการโปรดไม่สำเร็จ · ลองใหม่"
          : en
            ? "Loading…"
            : "กำลังโหลด…"}
      </Button>
    );

  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    setFull(false);
    try {
      const options = await memberRequest(userId, createSupabaseBrowserClient());
      const result = active
        ? await removeMyFavorite(entityType, entityId, options)
        : await addMyFavorite(entityType, entityId, options);
      setActive(result.active);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "FAVORITES_FULL") setFull(true);
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        aria-pressed={active}
        disabled={busy}
        onClick={() => void toggle()}
        type="button"
        variant={active ? "default" : "outline"}
      >
        {en
          ? busy
            ? "Saving…"
            : active
              ? "★ In favorites"
              : "☆ Add to favorites"
          : busy
            ? "กำลังบันทึก…"
            : active
              ? "★ อยู่ในรายการโปรด"
              : "☆ เพิ่มในรายการโปรด"}
      </Button>
      {full && (
        <span role="status" className="text-sm text-muted-foreground">
          {en
            ? "You have 100 favorites. Remove one before adding another."
            : "รายการโปรดครบ 100 รายการแล้ว ลบรายการเดิมก่อนเพิ่มใหม่"}{" "}
          <Link
            className="text-primary underline"
            href={en ? "/community?language=en" : "/community"}
          >
            {en ? "Manage favorites" : "จัดการรายการโปรด"}
          </Link>
        </span>
      )}
      {failed && (
        <span className="text-sm text-destructive">
          {en ? "Could not save. Please try again." : "บันทึกไม่สำเร็จ กรุณาลองใหม่"}
        </span>
      )}
    </div>
  );
}
