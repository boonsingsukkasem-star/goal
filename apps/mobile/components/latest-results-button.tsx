import { getDateKey, getLatestResultQuery } from "@goal-app/config";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";

export function LatestResultsButton({
  onOpen,
  en = false,
}: {
  onOpen?: (date: string) => void;
  en?: boolean;
}) {
  const request = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "empty" | "failed">("idle");

  useFocusEffect(
    useCallback(() => {
      setStatus("idle");
      return () => {
        request.current?.abort();
        request.current = null;
      };
    }, []),
  );

  async function openLatest() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    try {
      const page = await goalApi.listFootballFixtures(getLatestResultQuery(), {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const latest = page.data[0];
      if (!latest) {
        setStatus("empty");
        return;
      }
      const date = getDateKey(new Date(latest.startsAt));
      setStatus("idle");
      if (onOpen) onOpen(date);
      else
        router.push({
          pathname: "/fixtures",
          params: { date, status: "finished", ...(en ? { language: "en" } : {}) },
        });
    } catch {
      if (!controller.signal.aborted) setStatus("failed");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <View className="mt-4 gap-2">
      <Pressable
        accessibilityRole="button"
        disabled={status === "loading"}
        onPress={() => void openLatest()}
        className="items-center rounded-full border border-primary px-4 py-3"
      >
        <Text className="font-body-thai text-primary">
          {status === "loading"
            ? en
              ? "Finding recent results…"
              : "กำลังค้นหาผลย้อนหลัง…"
            : en
              ? "View latest results"
              : "ดูผลย้อนหลังล่าสุด"}
        </Text>
      </Pressable>
      {status === "empty" && (
        <Text className="text-center font-body-thai text-muted">
          {en ? "No results found in the past 365 days" : "ไม่พบผลการแข่งขันย้อนหลังในช่วง 365 วัน"}
        </Text>
      )}
      {status === "failed" && (
        <Text className="text-center font-body-thai text-primary">
          {en
            ? "Could not load previous results. Please retry."
            : "โหลดผลย้อนหลังไม่ได้ กรุณาลองใหม่"}
        </Text>
      )}
    </View>
  );
}
