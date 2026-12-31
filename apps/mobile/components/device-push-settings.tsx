import { useState, useSyncExternalStore } from "react";
import { Alert, Linking, Pressable, Text, View } from "react-native";

import { pushDevice } from "@/lib/notifications/register";

export function DevicePushSettings({ userId }: { userId: string }) {
  const [busy, setBusy] = useState(false);
  const status = useSyncExternalStore(pushDevice.subscribe, () => pushDevice.status(userId));
  const registered = status === "registered" || status === "delivery-unavailable";
  const removing = status === "removal-failed";

  async function change(enabled: boolean) {
    setBusy(true);
    try {
      if (!enabled) {
        await pushDevice.disable(userId);
        return;
      }
      const result = await pushDevice.enable(userId);
      if (result === "denied")
        Alert.alert("ยังไม่ได้อนุญาตการแจ้งเตือน", "เปิดสิทธิ์ในการตั้งค่าของอุปกรณ์", [
          { text: "ยกเลิก", style: "cancel" },
          {
            text: "เปิดการตั้งค่า",
            onPress: () =>
              void Linking.openSettings().catch(() => Alert.alert("เปิดการตั้งค่าไม่ได้")),
          },
        ]);
    } catch {
      Alert.alert(
        enabled ? "ลงทะเบียนอุปกรณ์ไม่ได้" : "ยังปิดการแจ้งเตือนไม่สำเร็จ",
        "กรุณาลองอีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  if (status === "signing-out") return null;
  if (status === "unsupported") {
    return (
      <Text className="mt-4 font-body-thai text-sm text-muted">
        แอปเวอร์ชันนี้ไม่รองรับการแจ้งเตือนแบบ Push ดูประวัติการแจ้งเตือนด้านล่างได้
      </Text>
    );
  }
  return (
    <View className="mt-4 rounded-[28px] border border-border bg-surface p-6">
      <Text className="font-headline-thai text-xl text-foreground">การแจ้งเตือนบนอุปกรณ์นี้</Text>
      <Text className="mt-2 font-body-thai text-sm text-muted" accessibilityLiveRegion="polite">
        {status === "checking"
          ? "กำลังตรวจสอบการแจ้งเตือน…"
          : status === "delivery-unavailable"
            ? "ลงทะเบียนอุปกรณ์แล้ว แต่เซิร์ฟเวอร์ยังส่งการแจ้งเตือนไม่ได้ ดูประวัติด้านล่างได้"
            : status === "failed"
              ? "ตรวจสอบสถานะไม่ได้ ลองลงทะเบียนอีกครั้งหรือปิดการแจ้งเตือน"
              : removing
                ? "ยังปิดการแจ้งเตือนไม่สำเร็จ คุณอาจยังได้รับข้อความบนอุปกรณ์นี้"
                : status === "denied"
                  ? "ยังไม่ได้อนุญาตการแจ้งเตือนในการตั้งค่าอุปกรณ์"
                  : registered
                    ? "เปิดแล้วสำหรับบัญชีนี้"
                    : "ปิดแล้วสำหรับบัญชีนี้ ไม่กระทบอุปกรณ์อื่น"}
      </Text>
      {!registered && !removing && status !== "checking" && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          className="mt-2 py-2"
          onPress={() => void change(true)}
        >
          <Text className="font-body-thai text-primary">เปิดการแจ้งเตือนบนอุปกรณ์นี้</Text>
        </Pressable>
      )}
      {(registered || removing || status === "failed") && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          className="mt-2 py-2"
          onPress={() => void change(false)}
        >
          <Text className="font-body-thai text-primary">
            {removing ? "ลองปิดอีกครั้ง" : "ปิดการแจ้งเตือนบนอุปกรณ์นี้"}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
