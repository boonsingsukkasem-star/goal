"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function LiveRefresh({
  intervalMs,
  retryable,
  en,
}: {
  intervalMs: number | null;
  retryable?: boolean;
  en?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (intervalMs === null || pending) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, intervalMs);
    return () => window.clearInterval(interval);
  }, [router, intervalMs, pending]);
  if (!retryable) return null;
  return (
    <button
      type="button"
      className="mt-3 min-h-11 self-center px-4 text-sm font-semibold text-primary underline underline-offset-4 disabled:opacity-60"
      disabled={pending}
      aria-busy={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {pending
        ? en
          ? "Refreshing…"
          : "กำลังโหลด…"
        : en
          ? "Refresh match details"
          : "โหลดรายละเอียดอีกครั้ง"}
    </button>
  );
}
