import { useState, useSyncExternalStore } from "react";
import { Alert, Linking, Pressable, Text, View } from "react-native";

import { pushDevice } from "@/lib/notifications/register";

const pushStatus = {
  checking: { en: "Checking notification settings…", th: "กำลังตรวจสอบการแจ้งเตือน…" },
  "delivery-unavailable": {
    en: "Device registered. The server cannot send push notifications yet. Your inbox is available below.",
    th: "ลงทะเบียนอุปกรณ์แล้ว แต่เซิร์ฟเวอร์ยังส่งการแจ้งเตือนไม่ได้ ดูประวัติด้านล่างได้",
  },
  failed: {
    en: "Could not check the status. Try registering again or turn off notifications.",
    th: "ตรวจสอบสถานะไม่ได้ ลองลงทะเบียนอีกครั้งหรือปิดการแจ้งเตือน",
  },
  "removal-failed": {
    en: "Could not turn off notifications. You may still receive alerts on this device.",
    th: "ยังปิดการแจ้งเตือนไม่สำเร็จ คุณอาจยังได้รับข้อความบนอุปกรณ์นี้",
  },
  denied: {
    en: "Notifications are blocked in your device settings.",
    th: "ยังไม่ได้อนุญาตการแจ้งเตือนในการตั้งค่าอุปกรณ์",
  },
  registered: { en: "Enabled for this account", th: "เปิดแล้วสำหรับบัญชีนี้" },
  disabled: {
    en: "Off for this account on this device only",
    th: "ปิดแล้วสำหรับบัญชีนี้ ไม่กระทบอุปกรณ์อื่น",
  },
};

export function DevicePushSettings({ userId, en }: { userId: string; en: boolean }) {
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
        Alert.alert(
          en ? "Notifications are not allowed" : "ยังไม่ได้อนุญาตการแจ้งเตือน",
          en ? "Allow notifications in your device settings." : "เปิดสิทธิ์ในการตั้งค่าของอุปกรณ์",
          [
            { text: en ? "Cancel" : "ยกเลิก", style: "cancel" },
            {
              text: en ? "Open settings" : "เปิดการตั้งค่า",
              onPress: () =>
                void Linking.openSettings().catch(() =>
                  Alert.alert(en ? "Could not open settings" : "เปิดการตั้งค่าไม่ได้"),
                ),
            },
          ],
        );
    } catch {
      Alert.alert(
        enabled
          ? en
            ? "Could not register this device"
            : "ลงทะเบียนอุปกรณ์ไม่ได้"
          : en
            ? "Could not turn off notifications"
            : "ยังปิดการแจ้งเตือนไม่สำเร็จ",
        en ? "Please try again." : "กรุณาลองอีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  if (status === "signing-out") return null;
  if (status === "unsupported") {
    return (
      <Text className="mt-4 font-body-thai text-sm text-muted">
        {en
          ? "This app version does not support push notifications. Your inbox is available below."
          : "แอปเวอร์ชันนี้ไม่รองรับการแจ้งเตือนแบบ Push ดูประวัติการแจ้งเตือนด้านล่างได้"}
      </Text>
    );
  }
  return (
    <View className="mt-4 rounded-lg border border-border bg-surface p-6">
      <Text className="font-headline-thai text-xl text-foreground">
        {en ? "Notifications on this device" : "การแจ้งเตือนบนอุปกรณ์นี้"}
      </Text>
      <Text className="mt-2 font-body-thai text-sm text-muted" accessibilityLiveRegion="polite">
        {pushStatus[status][en ? "en" : "th"]}
      </Text>
      {!registered && !removing && status !== "checking" && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          className="mt-2 py-2"
          onPress={() => void change(true)}
        >
          <Text className="font-body-thai text-primary">
            {en ? "Turn on notifications on this device" : "เปิดการแจ้งเตือนบนอุปกรณ์นี้"}
          </Text>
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
            {removing
              ? en
                ? "Retry turning off notifications"
                : "ลองปิดอีกครั้ง"
              : en
                ? "Turn off notifications on this device"
                : "ปิดการแจ้งเตือนบนอุปกรณ์นี้"}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
