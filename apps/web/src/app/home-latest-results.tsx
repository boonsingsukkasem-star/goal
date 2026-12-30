"use client";

import { listFootballFixtures } from "@goal-app/api-client";
import { getDateKey, getLatestResultQuery } from "@goal-app/config";
import { useCallback, useState, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { configureGoalBrowserApi } from "@/lib/api-browser";

export function useLatestResultDate(pendingRef: RefObject<AbortController | null>) {
  const [notice, setNotice] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);

  async function findLatest(onFound: (date: string) => void) {
    if (finding) return;
    pendingRef.current?.abort();
    const request = new AbortController();
    pendingRef.current = request;
    setFinding(true);
    setNotice(null);
    try {
      configureGoalBrowserApi({ optionalAuth: true });
      const result = await listFootballFixtures(getLatestResultQuery(), {
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      const latest = result.data[0];
      if (latest) return onFound(getDateKey(new Date(latest.startsAt)));
      setNotice("ไม่พบผลการแข่งขันที่บันทึกไว้ใน 365 วันที่ผ่านมา");
    } catch {
      if (!request.signal.aborted) setNotice("ค้นหาผลการแข่งขันล่าสุดไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      if (pendingRef.current === request) {
        pendingRef.current = null;
        setFinding(false);
      }
    }
  }

  const resetLatest = useCallback(() => {
    setNotice(null);
    setFinding(false);
  }, []);

  return { findLatest, finding, notice, resetLatest };
}

export function LatestResultsButton({ onClick }: { onClick: () => void }) {
  return (
    <Button className="h-auto max-w-full whitespace-normal" onClick={onClick} variant="outline">
      ดูผลการแข่งขันล่าสุดที่บันทึกไว้
    </Button>
  );
}

export function SavedResultsDate({ date }: { date: string }) {
  return (
    <p className="mb-3 text-sm font-semibold" role="status">
      ผลการแข่งขันล่าสุดที่บันทึกไว้ ·{" "}
      <time dateTime={date}>
        {new Date(`${date}T00:00:00+07:00`).toLocaleDateString("th-TH", {
          dateStyle: "long",
          timeZone: "Asia/Bangkok",
        })}
      </time>
    </p>
  );
}
