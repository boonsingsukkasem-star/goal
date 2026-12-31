export type Mode = "latest" | "trending" | "personalized";

export const categories = [
  ["all", "ทุกหมวด", "All"],
  ["breaking", "ข่าวด่วน", "Breaking"],
  ["transfer", "ซื้อขาย", "Transfers"],
  ["match", "ผลแข่ง", "Matches"],
  ["injury", "บาดเจ็บ", "Injuries"],
  ["lineup", "รายชื่อ", "Lineups"],
  ["interview", "สัมภาษณ์", "Interviews"],
  ["general", "ทั่วไป", "General"],
] as const;

export function feedFilters(params: Record<string, unknown>) {
  // Web uses a single mode. Native links use tab and the optional Latest category.
  const requested = params.mode ?? params.tab;
  const mode: Mode =
    requested === "trending" || requested === "personalized" ? requested : "latest";
  const category =
    mode === "latest"
      ? (categories.find(([value]) => value === (params.mode ?? params.category))?.[0] ?? "all")
      : "all";
  return { mode, category };
}
