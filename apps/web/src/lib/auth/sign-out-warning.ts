export function signOutWarning(code: unknown) {
  if (code === "sign-out")
    return "ยังยืนยันการออกจากระบบในเบราว์เซอร์นี้ไม่ได้ กรุณาตรวจสอบบัญชีแล้วลองอีกครั้ง";
  if (code === "password-sign-out")
    return "เปลี่ยนรหัสผ่านแล้ว แต่ยังยืนยันการออกจากระบบทุกอุปกรณ์ไม่ได้ กรุณาตรวจสอบอุปกรณ์ที่ใช้งานอยู่";
  return null;
}
