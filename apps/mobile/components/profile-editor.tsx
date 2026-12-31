import type { UserProfileDto } from "@goal-app/api-client";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { getSupabaseClient } from "@/lib/auth/supabase";

type Props = {
  profile: UserProfileDto;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onSaved: (profile: UserProfileDto) => void;
};

export function ProfileEditor({ profile, busy, setBusy, onSaved }: Props) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");
  const [displayName, setName] = useState("");
  const [avatarUrl, setAvatar] = useState("");
  const [timezone, setTimezone] = useState("");
  const [locale, setLocale] = useState("th-TH");

  function edit() {
    setName(profile.displayName ?? "");
    setAvatar(profile.avatarUrl ?? "");
    setTimezone(profile.timezone);
    setLocale(profile.locale === "en-US" ? "en-US" : "th-TH");
    setMessage("");
    setEditing(true);
  }

  async function save() {
    const name = displayName.trim();
    const avatar = avatarUrl.trim();
    const zone = timezone.trim();
    if (!name || name.length > 80) return setMessage("ระบุชื่อที่แสดงไม่เกิน 80 ตัวอักษร");
    try {
      if (avatar) {
        const url = new URL(avatar);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error();
      }
    } catch {
      return setMessage("ใช้ URL รูปโปรไฟล์แบบ https:// หรือเว้นว่างไว้");
    }
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone }).format();
    } catch {
      return setMessage("ระบุเขตเวลาที่ถูกต้อง เช่น Asia/Bangkok");
    }
    setBusy(true);
    setMessage("");
    try {
      const client = getSupabaseClient();
      if (!client) throw new Error("Authentication unavailable");
      const { data, error } = await client
        .from("profiles")
        .update({
          display_name: name,
          avatar_url: avatar || null,
          timezone: zone,
          locale,
        })
        .eq("user_id", profile.id)
        .select("user_id")
        .single();
      if (error || data?.user_id !== profile.id) throw new Error("Profile update failed");
      onSaved({ ...profile, displayName: name, avatarUrl: avatar || null, timezone: zone, locale });
      setEditing(false);
      setMessage("บันทึกโปรไฟล์แล้ว");
    } catch {
      setMessage("บันทึกโปรไฟล์ไม่ได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="mt-4 gap-3">
      {!editing ? (
        <Pressable disabled={busy} onPress={edit}>
          <Text className="font-body-thai text-primary">แก้ไขโปรไฟล์</Text>
        </Pressable>
      ) : (
        <>
          {(
            [
              ["ชื่อที่แสดง", displayName, setName, 80],
              ["URL รูปโปรไฟล์", avatarUrl, setAvatar, 2048],
              ["เขตเวลา", timezone, setTimezone, 64],
            ] as const
          ).map(([label, value, change, maxLength]) => (
            <View key={label}>
              <Text className="font-body-thai text-sm text-muted">{label}</Text>
              <TextInput
                accessibilityLabel={label}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                className="mt-1 rounded-lg border border-border bg-background p-3 font-body-thai text-foreground"
                maxLength={maxLength}
                onChangeText={change}
                value={value}
              />
            </View>
          ))}
          <Text className="font-body-thai text-sm text-muted">ภาษาในโปรไฟล์</Text>
          <View className="flex-row gap-3">
            {(["th-TH", "en-US"] as const).map((code) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: locale === code }}
                disabled={busy}
                key={code}
                className="rounded-lg border border-border p-3"
                onPress={() => setLocale(code)}
              >
                <Text
                  className={
                    locale === code ? "font-body-thai text-primary" : "font-body-thai text-muted"
                  }
                >
                  {code === "th-TH" ? "ไทย" : "English"}
                </Text>
              </Pressable>
            ))}
          </View>
          <View className="flex-row gap-3">
            <Pressable
              className="rounded-lg bg-primary p-3"
              disabled={busy}
              onPress={() => void save()}
            >
              <Text className="font-body-thai text-primary-foreground">บันทึกโปรไฟล์</Text>
            </Pressable>
            <Pressable
              className="p-3"
              disabled={busy}
              onPress={() => {
                setMessage("");
                setEditing(false);
              }}
            >
              <Text className="font-body-thai text-muted">ยกเลิก</Text>
            </Pressable>
          </View>
        </>
      )}
      {message && (
        <Text accessibilityRole="alert" className="font-body-thai text-primary">
          {message}
        </Text>
      )}
    </View>
  );
}
