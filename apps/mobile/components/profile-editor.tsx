import type { UserProfileDto } from "@goal-app/api-client";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { getSupabaseClient } from "@/lib/auth/supabase";

type Props = {
  profile: UserProfileDto;
  busy: boolean;
  en?: boolean;
  setBusy: (value: boolean) => void;
  onSaved: (profile: UserProfileDto, language?: "en" | "th") => void;
};

export function ProfileEditor({ profile, busy, setBusy, onSaved, en = false }: Props) {
  const [baseline, setBaseline] = useState<UserProfileDto | null>(null);
  const [message, setMessage] = useState("");
  const [displayName, setName] = useState("");
  const [avatarUrl, setAvatar] = useState("");
  const [timezone, setTimezone] = useState("");
  const [locale, setLocale] = useState("th-TH");

  function edit() {
    setName(profile.displayName ?? "");
    setAvatar(profile.avatarUrl ?? "");
    setTimezone(profile.timezone);
    setLocale(profile.locale);
    setMessage("");
    setBaseline(profile);
  }

  async function save() {
    if (!baseline || baseline.id !== profile.id || busy) return;
    const name = displayName.trim();
    const avatar = avatarUrl.trim();
    const zone = timezone.trim();
    const nameChanged = name !== (baseline.displayName ?? "").trim();
    if (nameChanged && (!name || name.length > 80))
      return setMessage(
        en ? "Enter a display name of up to 80 characters." : "ระบุชื่อที่แสดงไม่เกิน 80 ตัวอักษร",
      );
    try {
      if (avatar) {
        const url = new URL(avatar);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error();
      }
    } catch {
      return setMessage(
        en
          ? "Enter an HTTPS profile image URL or leave it blank."
          : "ใช้ URL รูปโปรไฟล์แบบ https:// หรือเว้นว่างไว้",
      );
    }
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone }).format();
    } catch {
      return setMessage(
        en
          ? "Enter a valid time zone such as Asia/Bangkok."
          : "ระบุเขตเวลาที่ถูกต้อง เช่น Asia/Bangkok",
      );
    }
    // A background refresh must not turn untouched fields into edits.
    const changes = {
      ...(nameChanged && { display_name: name }),
      ...(avatar !== (baseline.avatarUrl ?? "").trim() && { avatar_url: avatar || null }),
      ...(zone !== baseline.timezone && { timezone: zone }),
      ...(locale !== baseline.locale && { locale }),
    };
    if (!Object.keys(changes).length) return setBaseline(null);
    setBusy(true);
    setMessage("");
    try {
      const client = getSupabaseClient();
      if (!client) throw new Error("Authentication unavailable");
      const { data, error } = await client
        .from("profiles")
        .update(changes)
        .eq("user_id", profile.id)
        .select("user_id,display_name,avatar_url,timezone,locale,updated_at")
        .single();
      if (error || data?.user_id !== profile.id) throw new Error("Profile update failed");
      const language = changes.locale ? (data.locale === "en-US" ? "en" : "th") : undefined;
      onSaved(
        {
          ...profile,
          displayName: data.display_name,
          avatarUrl: data.avatar_url,
          timezone: data.timezone,
          locale: data.locale,
          updatedAt: data.updated_at,
        },
        language,
      );
      setBaseline(null);
      setMessage((language ? language === "en" : en) ? "Profile saved" : "บันทึกโปรไฟล์แล้ว");
    } catch {
      setMessage(
        en ? "Could not save your profile. Try again." : "บันทึกโปรไฟล์ไม่ได้ กรุณาลองใหม่อีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="mt-4 gap-3">
      {!baseline ? (
        <Pressable disabled={busy} onPress={edit}>
          <Text className="font-body-thai text-primary">
            {en ? "Edit profile" : "แก้ไขโปรไฟล์"}
          </Text>
        </Pressable>
      ) : (
        <>
          {(
            [
              [en ? "Display name" : "ชื่อที่แสดง", displayName, setName, 80],
              [en ? "Profile image URL" : "URL รูปโปรไฟล์", avatarUrl, setAvatar, 2048],
              [en ? "Time zone" : "เขตเวลา", timezone, setTimezone, 64],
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
          <Text className="font-body-thai text-sm text-muted">
            {en ? "Profile language" : "ภาษาในโปรไฟล์"}
          </Text>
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
              <Text className="font-body-thai text-primary-foreground">
                {en ? "Save profile" : "บันทึกโปรไฟล์"}
              </Text>
            </Pressable>
            <Pressable
              className="p-3"
              disabled={busy}
              onPress={() => {
                setMessage("");
                setBaseline(null);
              }}
            >
              <Text className="font-body-thai text-muted">{en ? "Cancel" : "ยกเลิก"}</Text>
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
