import { ApiRequestError } from "@goal-app/api-client";
import { useEffect, useState } from "react";
import { Pressable, Text } from "react-native";

// Each profile screen is keyed by its route so only a retry can retain previous data.
export function useFootballProfile<T>(id: number | null, load: (id: number) => Promise<T>) {
  const [profile, setProfile] = useState<T | null>(null);
  const [error, setError] = useState<"absent" | "unavailable" | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true;
    setError(null);
    setPending(true);
    void load(id)
      .then((value) => {
        if (active) setProfile(value);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof ApiRequestError && reason.status === 404 ? "absent" : "unavailable",
          );
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [id, load, attempt]);
  return {
    profile,
    error: id ? error : ("absent" as const),
    pending,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function IncompleteFixturesNotice({
  en,
  pending,
  failed,
  retry,
}: {
  en: boolean;
  pending: boolean;
  failed: boolean;
  retry: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: pending }}
      className="mt-3 rounded-md border border-primary/40 p-3"
      disabled={pending}
      onPress={retry}
    >
      <Text className="font-body-thai text-sm text-primary">
        {en
          ? pending
            ? "Updating fixtures…"
            : failed
              ? "Update failed · Retry"
              : "Fixtures may be incomplete · Retry"
          : pending
            ? "กำลังอัปเดตข้อมูลการแข่งขัน…"
            : failed
              ? "อัปเดตไม่สำเร็จ · ลองใหม่"
              : "ข้อมูลการแข่งขันอาจไม่ครบ · ลองใหม่"}
      </Text>
    </Pressable>
  );
}
