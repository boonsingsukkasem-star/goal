import {
  MemberChangedError,
  memberRequest,
  memberRead,
  profileChanges,
  type UserProfileDto,
} from "@goal-app/api-client";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { getSupabaseClient } from "@/lib/auth/supabase";
import { goalApi } from "@/lib/api";

type Props = {
  profile: UserProfileDto;
  busy: boolean;
  en?: boolean;
  setBusy: (value: boolean) => void;
  onSaved: (profile: UserProfileDto, language?: "en" | "th") => void;
};

export function ProfileEditor({ profile, busy, setBusy, onSaved, en = false }: Props) {
  const [baseline, setBaseline] = useState<UserProfileDto | null>(null);
  const [conflict, setConflict] = useState(false);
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
    setConflict(false);
    setBaseline(profile);
  }

  async function save() {
    if (!baseline || baseline.id !== profile.id || busy) return;
    const result = profileChanges(baseline, { displayName, avatarUrl, locale, timezone });
    if ("error" in result) {
      const errors = {
        displayName: en
          ? "Enter a display name of up to 80 characters."
          : "ระบุชื่อที่แสดงไม่เกิน 80 ตัวอักษร",
        avatarUrl: en
          ? "Enter an HTTPS profile image URL or leave it blank."
          : "ใช้ URL รูปโปรไฟล์แบบ https:// หรือเว้นว่างไว้",
        timezone: en
          ? "Enter a valid time zone such as Asia/Bangkok."
          : "ระบุเขตเวลาที่ถูกต้อง เช่น Asia/Bangkok",
        locale: en ? "Choose a supported language." : "เลือกภาษาที่รองรับ",
      };
      return setMessage(errors[result.error]);
    }
    if (!result.patch) {
      setMessage("");
      setBaseline(null);
      return;
    }
    await submit(result.patch);
  }

  async function submit(patch: Parameters<typeof goalApi.updateMyProfile>[0] | null) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const client = getSupabaseClient();
      const saved = patch
        ? await goalApi.updateMyProfile(patch, await memberRequest(profile.id, client))
        : await memberRead(undefined, async (signal) =>
            goalApi.getMyProfile(await memberRequest(profile.id, client, signal)),
          );
      if (saved.id !== profile.id) throw new MemberChangedError();
      const language = patch?.locale ? (saved.locale === "en-US" ? "en" : "th") : undefined;
      onSaved(saved, language);
      setBaseline(null);
      setConflict(false);
      setMessage(
        patch ? ((language ? language === "en" : en) ? "Profile saved" : "บันทึกโปรไฟล์แล้ว") : "",
      );
    } catch (error) {
      if (error instanceof MemberChangedError) {
        setMessage(
          en
            ? "Your account has changed. Reopen your profile before editing."
            : "บัญชีที่ใช้งานเปลี่ยนไป กรุณาเปิดโปรไฟล์ใหม่ก่อนแก้ไข",
        );
      } else if ((error as { status?: number })?.status === 409) {
        setConflict(true);
        setMessage(
          en
            ? "This profile changed elsewhere. Reloading will discard your draft."
            : "ข้อมูลโปรไฟล์เปลี่ยนไปจากอุปกรณ์อื่น หากโหลดใหม่จะทิ้งการแก้ไขที่ยังไม่บันทึก",
        );
      } else
        setMessage(
          patch
            ? en
              ? "Could not save your profile. Try again."
              : "บันทึกโปรไฟล์ไม่ได้ กรุณาลองใหม่อีกครั้ง"
            : en
              ? "Could not reload your profile. Try again."
              : "โหลดโปรไฟล์ไม่ได้ กรุณาลองใหม่อีกครั้ง",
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
      {baseline && conflict && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit(null)}>
          <Text className="font-body-thai text-primary">
            {en ? "Reload latest profile" : "โหลดโปรไฟล์ล่าสุด"}
          </Text>
        </Pressable>
      )}
      {message && (
        <Text accessibilityRole="alert" className="font-body-thai text-primary">
          {message}
        </Text>
      )}
    </View>
  );
}
