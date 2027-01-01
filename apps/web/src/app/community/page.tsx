import type { Metadata } from "next";
import { connection } from "next/server";

import { CommunityView } from "./community-dashboard";

export const metadata: Metadata = {
  description: "รายการโปรด แมตช์ที่ติดตาม Feed ส่วนตัว และการตั้งค่าแจ้งเตือนฟุตบอล",
  title: "Community & Personalized Feed",
};

export default async function CommunityPage() {
  await connection();
  return <CommunityView />;
}
