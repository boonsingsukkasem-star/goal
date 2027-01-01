import { authHref } from "@/lib/football-links";
import { ApiRequestError, memberRead, memberRequest } from "@goal-app/api-client";
import { Link, router, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { useAuth } from "@/lib/auth/auth-context";

type FavoriteProps = {
  en: boolean;
  entityId: number;
  entityType: "league" | "player" | "team";
};

export function FavoriteButton(props: FavoriteProps) {
  const { loading, session } = useAuth();
  return (
    <FavoriteControl
      key={JSON.stringify([session?.user.id, props.entityType, props.entityId])}
      {...props}
      loading={loading}
      userId={session?.user.id}
    />
  );
}

function FavoriteControl({
  en,
  entityId,
  entityType,
  loading,
  userId,
}: FavoriteProps & { loading: boolean; userId: string | undefined }) {
  const focused = useIsFocused();
  const [fetching, setFetching] = useState(true);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(false);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // A refocus during a write can return the old list after the mutation confirms.
    if (!focused || saving.current) return;
    setActive(false);
    setFailed(false);
    setFull(false);
    if (!userId) return;
    setFetching(true);
    const controller = new AbortController();
    void memberRead(controller.signal, async (signal) =>
      goalApi.listMyFavorites(await memberRequest(userId, getSupabaseClient(), signal)),
    )
      .then((favorites) => {
        if (!controller.signal.aborted)
          setActive(
            favorites.data.some(
              (favorite) => favorite.entityId === entityId && favorite.entityType === entityType,
            ),
          );
      })
      .catch(() => !controller.signal.aborted && setFailed(true))
      .finally(() => !controller.signal.aborted && setFetching(false));
    return () => {
      controller.abort();
    };
  }, [entityId, entityType, userId, focused, retry]);

  const toggle = async () => {
    if (!userId) {
      router.push(authHref(en));
      return;
    }
    if (failed) {
      setRetry((n) => n + 1);
      return;
    }
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    setFull(false);
    try {
      const options = await memberRequest(userId, getSupabaseClient());
      const result = active
        ? await goalApi.removeMyFavorite(entityType, entityId, options)
        : await goalApi.addMyFavorite(entityType, entityId, options);
      setActive(result.active);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "FAVORITES_FULL") setFull(true);
      else setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const disabled = busy || loading || (Boolean(userId) && fetching);
  return (
    <View className="items-start">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled, selected: active }}
        className={active ? "bg-primary px-5 py-3" : "border border-primary px-5 py-3"}
        disabled={disabled}
        onPress={() => void toggle()}
      >
        <Text
          className={`${en ? "font-label" : "font-body-thai"} ${active ? "text-primary-foreground" : "text-primary"}`}
        >
          {en
            ? busy
              ? "Saving…"
              : disabled
                ? "Loading…"
                : failed
                  ? "Retry"
                  : active
                    ? "★ In favorites"
                    : "☆ Add to favorites"
            : busy
              ? "กำลังบันทึก…"
              : disabled
                ? "กำลังโหลด…"
                : failed
                  ? "ลองใหม่"
                  : active
                    ? "★ อยู่ในรายการโปรด"
                    : "☆ เพิ่มในรายการโปรด"}
        </Text>
      </Pressable>
      {full && (
        <>
          <Text accessibilityLiveRegion="polite" className="mt-2 font-body-thai text-sm text-muted">
            {en
              ? "You have 100 favorites. Remove one before adding another."
              : "รายการโปรดครบ 100 รายการแล้ว ลบรายการเดิมก่อนเพิ่มใหม่"}
          </Text>
          <Link
            className="py-3 font-body-thai text-sm text-primary"
            href={en ? "/community?language=en" : "/community"}
          >
            {en ? "Manage favorites" : "จัดการรายการโปรด"}
          </Link>
        </>
      )}
      {failed && (
        <Text className="mt-2 font-body-thai text-sm text-destructive">
          {en
            ? "Could not check favorites. Please try again."
            : "ตรวจสอบรายการโปรดไม่สำเร็จ กรุณาลองใหม่"}
        </Text>
      )}
    </View>
  );
}
