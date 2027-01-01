export function signOutWarning(code: unknown, en = false) {
  if (code === "sign-out")
    return en
      ? "We could not confirm sign-out in this browser. Check your account and try again."
      : "ยังยืนยันการออกจากระบบในเบราว์เซอร์นี้ไม่ได้ กรุณาตรวจสอบบัญชีแล้วลองอีกครั้ง";
  if (code === "password-sign-out")
    return en
      ? "Your password changed, but we could not confirm sign-out on all devices. Check your active sessions."
      : "เปลี่ยนรหัสผ่านแล้ว แต่ยังยืนยันการออกจากระบบทุกอุปกรณ์ไม่ได้ กรุณาตรวจสอบอุปกรณ์ที่ใช้งานอยู่";
  return null;
}
