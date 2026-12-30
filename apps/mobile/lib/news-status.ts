import type { NewsArticlePage } from "@goal-app/api-client";
import type { NewsLanguage } from "@goal-app/contracts";

const titles = {
  latest: { th: "ข่าวล่าสุด", en: "Latest news" },
  trending: { th: "ข่าวมาแรง", en: "Trending news" },
  personalized: { th: "ข่าวสำหรับคุณ", en: "Personalized news" },
  related: { th: "ข่าวที่เกี่ยวข้อง", en: "Related news" },
};
export function newsWarning(
  status: NewsArticlePage["feedStatus"],
  hasItems: boolean,
  section: keyof typeof titles | boolean,
  language: NewsLanguage = "th",
) {
  if (status !== "stale" && status !== "unavailable") return null;
  const key = typeof section === "boolean" ? (section ? "trending" : "latest") : section;
  const title = titles[key][language];
  if (language === "en")
    return (
      title +
      (hasItems ? " is out of date. Showing saved stories." : " is temporarily unavailable.")
    );
  return (
    title + (hasItems ? "ยังไม่อัปเดต กำลังแสดงข่าวที่บันทึกไว้" : "ไม่พร้อมให้บริการชั่วคราว")
  );
}
