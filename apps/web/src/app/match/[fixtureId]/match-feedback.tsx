"use client";

import { Refresh, WarningTriangle } from "iconoir-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { StatePanel } from "@/components/shared/state-panel";
import { Button } from "@/components/ui/button";

export function MatchFeedback({ retry }: { retry?: () => void }) {
  const en = useSearchParams()?.get("language") === "en";
  const [pending, startTransition] = useTransition();
  const title = retry
    ? en
      ? "Could not load match details"
      : "โหลดรายละเอียดการแข่งขันไม่ได้"
    : en
      ? "Match not found"
      : "ไม่พบการแข่งขัน";
  return (
    <main
      lang={en ? "en" : "th"}
      className="mx-auto flex min-h-screen w-full max-w-3xl items-center px-5 py-10"
    >
      <StatePanel
        title={title}
        className="w-full border-primary/40"
        icon={WarningTriangle}
        description={
          retry
            ? en
              ? "Please try again in a moment."
              : "ข้อมูลอาจขัดข้องชั่วคราว กรุณาลองอีกครั้ง"
            : en
              ? "Check the match link or choose another fixture."
              : "ตรวจสอบลิงก์หรือเลือกคู่อื่นจากโปรแกรมการแข่งขัน"
        }
        action={
          <div className="flex flex-wrap justify-center gap-3">
            {retry && (
              <Button disabled={pending} onClick={() => startTransition(retry)}>
                <Refresh aria-hidden="true" />{" "}
                {pending ? (en ? "Loading…" : "กำลังโหลด…") : en ? "Retry" : "ลองใหม่"}
              </Button>
            )}
            <Button asChild variant={retry ? "outline" : "default"}>
              <Link href="/fixtures" prefetch={false}>
                {en ? "Fixtures and results" : "โปรแกรมและผลการแข่งขัน"}
              </Link>
            </Button>
          </div>
        }
      />
    </main>
  );
}
