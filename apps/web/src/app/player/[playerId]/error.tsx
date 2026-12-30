"use client";

import { ProfileFailure } from "@/components/football/profile-feedback";

export default function ProfileError({ retry }: { error: unknown; retry: () => void }) {
  return <ProfileFailure title="โหลดข้อมูลนักเตะไม่สำเร็จ" retry={retry} />;
}
