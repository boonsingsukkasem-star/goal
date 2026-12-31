"use client";

import {
  ApiRequestError,
  addMyFavorite,
  listMyFavorites,
  removeMyFavorite,
} from "@goal-app/api-client";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useCommunityUser } from "./use-community-user";

export function FavoriteButton({
  entityId,
  entityType,
  seasonId,
}: {
  entityId: number;
  entityType: "league" | "player" | "team";
  seasonId?: number;
}) {
  const userId = useCommunityUser();
  if (userId === null) {
    const next =
      entityType === "league" && seasonId
        ? encodeURIComponent(`/league/${entityId}?seasonId=${seasonId}`)
        : `/${entityType}/${entityId}`;
    return (
      <Button asChild variant="outline">
        <Link href={`/login?next=${next}`}>เข้าสู่ระบบเพื่อเพิ่มรายการโปรด</Link>
      </Button>
    );
  }
  if (!userId)
    return (
      <Button disabled variant="outline">
        กำลังโหลด…
      </Button>
    );
  return (
    <FavoriteToggle
      key={`${userId}:${entityType}:${entityId}`}
      entityId={entityId}
      entityType={entityType}
    />
  );
}

function FavoriteToggle({
  entityId,
  entityType,
}: {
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
    void listMyFavorites({ signal })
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
  }, [entityId, entityType, attempt]);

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
        {failed ? "โหลดรายการโปรดไม่สำเร็จ · ลองใหม่" : "กำลังโหลด…"}
      </Button>
    );

  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    setFull(false);
    try {
      const result = active
        ? await removeMyFavorite(entityType, entityId)
        : await addMyFavorite(entityType, entityId);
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
        {busy ? "กำลังบันทึก…" : active ? "★ อยู่ในรายการโปรด" : "☆ เพิ่มในรายการโปรด"}
      </Button>
      {full && (
        <span role="status" className="text-sm text-muted-foreground">
          รายการโปรดครบ 100 รายการแล้ว ลบรายการเดิมก่อนเพิ่มใหม่{" "}
          <Link className="text-primary underline" href="/community">
            จัดการรายการโปรด
          </Link>
        </span>
      )}
      {failed && <span className="text-sm text-destructive">บันทึกไม่สำเร็จ กรุณาลองใหม่</span>}
    </div>
  );
}
