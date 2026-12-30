import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

type Result = { status: "queued" | "running" | "completed" | "failed" | null };

export function useAiResult<T extends Result>(read: (() => Promise<T>) | null) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!read) {
        setResult(null);
        setError(null);
        setPending(false);
        return;
      }
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      const deadline = Date.now() + 180_000;
      setError(null);
      const refresh = async () => {
        try {
          const response = await read();
          if (!active) return;
          setResult(response);
          const queued = response.status === "queued" || response.status === "running";
          if (queued && Date.now() < deadline) {
            setPending(true);
            timer = setTimeout(refresh, 5_000);
            return;
          }
          setPending(false);
          if (queued) setError("การวิเคราะห์ใช้เวลานานกว่าปกติ");
          else if (response.status === "failed")
            setError("วิเคราะห์ไม่สำเร็จ ลองส่งคำขอใหม่อีกครั้ง");
          else setError(null);
        } catch {
          if (active) {
            setPending(false);
            setError("โหลดผลวิเคราะห์ไม่ได้ชั่วคราว");
          }
        }
      };
      void refresh();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [read, revision]),
  );
  const refresh = () => {
    setPending(true);
    setRevision((value) => value + 1);
  };
  return { result, pending, error, refresh };
}
