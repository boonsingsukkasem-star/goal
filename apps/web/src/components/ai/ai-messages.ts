// Both AI screens distinguish a delayed read from a submission whose outcome is unknown.
export const aiMessages = {
  en: {
    unavailable: "AI is temporarily unavailable. Try again later.",
    quota: "You’ve reached your daily AI limit.",
    unknown: "We can’t confirm whether your request was received. Check again later.",
    remaining: (count: number) => `AI requests remaining at submission · ${count}`,
    recheck: "Check result again",
    delayed: "The result is taking longer than expected. Checking again won’t use another request.",
    missingMatch: "Match not found.",
    signInMatch: "Sign in again to use AI Tactics.",
    signInCompare: "Sign in again to use AI Compare.",
    readFailed: "Could not load analysis. Check the result again.",
  },
  th: {
    unavailable: "บริการ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง",
    quota: "ใช้สิทธิ์ AI ครบสำหรับวันนี้แล้ว",
    unknown: "ยังยืนยันไม่ได้ว่าระบบได้รับคำขอ กรุณาตรวจสอบอีกครั้งในภายหลัง",
    remaining: (count: number) => `สิทธิ์ AI คงเหลือ ${count} ครั้ง ณ เวลาส่งคำขอ`,
    recheck: "ตรวจสอบผลอีกครั้ง",
    delayed: "ยังไม่ได้รับผลวิเคราะห์ ตรวจสอบงานเดิมได้โดยไม่ใช้สิทธิ์เพิ่ม",
    missingMatch: "ไม่พบแมตช์นี้",
    signInMatch: "กรุณาเข้าสู่ระบบใหม่ก่อนใช้ AI Tactics",
    signInCompare: "กรุณาเข้าสู่ระบบใหม่ก่อนใช้ AI Comparison",
    readFailed: "โหลดบทวิเคราะห์ไม่ได้ กรุณาตรวจสอบผลอีกครั้ง",
  },
} as const;
