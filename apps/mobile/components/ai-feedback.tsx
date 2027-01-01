import { authHref } from "@/lib/football-links";
import { Link } from "expo-router";
import { Pressable, Text } from "react-native";
import type { AiIssue } from "@/lib/use-ai-result";

export function AiFeedback({
  en = false,
  match = false,
  issue,
  quota,
  retry,
}: {
  en?: boolean;
  match?: boolean;
  issue: AiIssue | null;
  quota: number | null;
  retry: () => void;
}) {
  const messages = {
    "profile-missing": en
      ? "Team or player not found. Select a different profile."
      : "ไม่พบข้อมูลทีมหรือนักเตะ กรุณาเลือกใหม่",
    missing: match
      ? en
        ? "Match no longer available."
        : "ไม่พบการแข่งขันนี้แล้ว"
      : en
        ? "Comparison not found or expired. Request a new comparison."
        : "ไม่พบผลเปรียบเทียบหรือผลหมดอายุแล้ว กรุณาส่งคำขอใหม่",
    quota: en ? "Today's AI quota has been used." : "ใช้สิทธิ์ AI ครบสำหรับวันนี้แล้ว",
    unavailable: en
      ? "AI is temporarily unavailable. Please try again later."
      : "AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองอีกครั้งภายหลัง",
    failed: en
      ? match
        ? "Match analysis failed. Try a new request."
        : "AI comparison failed. Try a new request."
      : "วิเคราะห์ไม่สำเร็จ ลองส่งคำขอใหม่อีกครั้ง",
    timeout: en ? "Analysis is taking longer than usual." : "การวิเคราะห์ใช้เวลานานกว่าปกติ",
    read: en ? "Could not load the result." : "โหลดผลวิเคราะห์ไม่ได้ชั่วคราว",
    request: match
      ? en
        ? "Could not confirm your request."
        : "ยืนยันคำขอวิเคราะห์ไม่ได้"
      : en
        ? "Could not confirm your request. Please try again."
        : "ยืนยันคำขอวิเคราะห์ไม่ได้ กรุณาลองอีกครั้ง",
  };
  if (issue === "expired")
    return (
      <Link className="mt-4 py-3 font-body-thai text-primary" href={authHref(en)}>
        {en ? "Session expired · Sign in again" : "เซสชันหมดอายุ · เข้าสู่ระบบใหม่"}
      </Link>
    );
  return (
    <>
      {quota !== null && issue !== "unavailable" && issue !== "missing" && issue !== "quota" && (
        <Text className="mt-3 font-body-thai text-sm text-muted">
          {en
            ? `AI requests remaining at submission · ${quota}`
            : `สิทธิ์ AI คงเหลือ ${quota} ครั้ง ณ เวลาส่งคำขอ`}
        </Text>
      )}
      {issue &&
        (issue === "timeout" || issue === "read" || (match && issue === "request") ? (
          <Pressable accessibilityRole="button" onPress={retry}>
            <Text className="mt-4 font-body-thai text-primary">
              {messages[issue]}
              {en ? " · Check again" : " · ตรวจสอบผลอีกครั้ง"}
            </Text>
          </Pressable>
        ) : (
          <Text
            accessibilityLiveRegion="polite"
            className="mt-4 font-body-thai text-sm text-destructive"
          >
            {messages[issue]}
          </Text>
        ))}
    </>
  );
}
