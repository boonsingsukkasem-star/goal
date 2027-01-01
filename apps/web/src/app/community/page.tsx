import type { Metadata } from "next";
import Link from "next/link";

import { CommunityDashboard, CommunityLanguageLink } from "./community-dashboard";

export const metadata: Metadata = {
  description: "รายการโปรด แมตช์ที่ติดตาม Feed ส่วนตัว และการตั้งค่าแจ้งเตือนฟุตบอล",
  title: "Community & Personalized Feed",
};

export default async function CommunityPage({
  searchParams,
}: {
  searchParams: Promise<{ language?: string | string[] }>;
}) {
  const en = (await searchParams).language === "en";
  return (
    <main
      lang={en ? "en" : "th"}
      className="mx-auto min-h-screen w-full max-w-6xl px-5 py-6 sm:px-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="font-label text-xs tracking-[0.2em] text-accent uppercase">Goal for you</p>
          <h1 className="mt-1 font-headline text-5xl font-bold">Community &amp; alerts</h1>
        </div>
        <div className="flex items-center gap-5 font-label text-sm text-primary">
          <CommunityLanguageLink en={en} />
          <Link href="/fixtures">{en ? "View fixtures →" : "ดูโปรแกรมการแข่งขัน →"}</Link>
        </div>
      </header>
      <CommunityDashboard en={en} />
    </main>
  );
}
