import { router, useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";

export function FavoriteButton({
  entityId,
  entityType,
}: {
  entityId: number;
  entityType: "league" | "player" | "team";
}) {
  const { loading, session } = useAuth();
  const focused = useIsFocused();
  const [fetching, setFetching] = useState(true);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!focused) return;
    setActive(false);
    setFailed(false);
    if (!session) return;
    setFetching(true);
    let mounted = true;
    void goalApi
      .listMyFavorites()
      .then((favorites) => {
        if (mounted)
          setActive(
            favorites.data.some(
              (favorite) => favorite.entityId === entityId && favorite.entityType === entityType,
            ),
          );
      })
      .catch(() => mounted && setFailed(true))
      .finally(() => mounted && setFetching(false));
    return () => {
      mounted = false;
    };
  }, [entityId, entityType, session, focused, retry]);

  const toggle = async () => {
    if (!session) {
      router.push("/auth");
      return;
    }
    if (failed) {
      setRetry((n) => n + 1);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      if (active) await goalApi.removeMyFavorite(entityType, entityId);
      else await goalApi.addMyFavorite(entityType, entityId);
      setActive((current) => !current);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const disabled = busy || loading || Boolean(session && fetching);
  return (
    <View className="items-start">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled, selected: active }}
        className={
          active
            ? "rounded-full bg-primary px-5 py-3"
            : "rounded-full border border-primary px-5 py-3"
        }
        disabled={disabled}
        onPress={() => void toggle()}
      >
        <Text className={active ? "font-label text-black" : "font-label text-primary"}>
          {busy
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
      {failed && (
        <Text className="mt-2 font-body-thai text-sm text-[#FF5D73]">
          ตรวจสอบรายการโปรดไม่สำเร็จ กรุณาลองใหม่
        </Text>
      )}
    </View>
  );
}
