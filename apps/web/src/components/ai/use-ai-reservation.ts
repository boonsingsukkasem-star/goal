import { useCallback, useEffect, useRef, useState } from "react";

export const reservationTimeout = "ยังยืนยันไม่ได้ว่าระบบได้รับคำขอ กรุณาตรวจสอบอีกครั้งในภายหลัง";

export function useAiReservation() {
  const active = useRef<AbortController | null>(null);
  const [requesting, setRequesting] = useState(false);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setRequesting(false);
  }, []);

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  async function reserve<T>(
    post: (signal: AbortSignal) => Promise<T>,
    accepted: (job: T) => void,
    failed: (error: unknown) => void,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setRequesting(true);
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      // Auth can stall before fetch gets the signal. Never resend a POST whose
      // outcome is unknown, even if that auth lookup eventually completes.
      const cancelled = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      const job = await Promise.race([post(signal), cancelled]);
      if (active.current === controller) accepted(job);
    } catch (error) {
      if (active.current === controller) failed(signal.aborted ? reservationTimeout : error);
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setRequesting(false);
      }
    }
  }

  return { cancel, requesting, reserve };
}
