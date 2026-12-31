import { Link, router, useIsFocused } from "expo-router";
import type { UserProfileDto } from "@goal-app/api-client";
import {
  Apple,
  ArrowLeft,
  Facebook,
  Google,
  Link as Link2,
  LogOut,
  Trash as Trash2,
} from "iconoir-react-native";
import { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ProfileEditor } from "@/components/profile-editor";
import { LegalLinks } from "@/components/legal-links";
import { getAppleDeletionCode } from "@/lib/auth/apple";
import { goalApi } from "@/lib/api";
import { linkOAuthIdentity, redirectTo } from "@/lib/auth/oauth";
import { clearAuthDestinations } from "@/lib/auth/signup-destination";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { useAuthSettings } from "@/lib/auth/providers";
import { useAuth } from "@/lib/auth/auth-context";
import { endPushSession, PushRemovalError } from "@/lib/notifications/register";

const identityProviders = [
  { icon: Google, label: "GOOGLE", provider: "google" },
  { icon: Facebook, label: "FACEBOOK", provider: "facebook" },
] as const;

class SessionChanged extends Error {}

async function accountSession(owner: string) {
  const client = getSupabaseClient();
  if (!client) throw new Error("Authentication unavailable");
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error) throw error;
  if (!session || session.user.id !== owner) throw new SessionChanged();
  return { client, session };
}

export default function AccountScreen() {
  const { loading, session } = useAuth();
  const settings = useAuthSettings();
  const focused = useIsFocused();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<{ owner: string; text: string } | null>(
    null,
  );
  const [profile, setProfile] = useState<UserProfileDto | null>(null);

  useEffect(() => {
    if (focused && !loading && !session && !busy) router.replace("/auth?next=account");
  }, [busy, focused, loading, session]);

  useEffect(() => {
    if (!session || !focused) return;
    setFailed(false);
    let active = true;
    void goalApi
      .getMyProfile()
      .then((value) => active && setProfile(value))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [focused, session, reload]);

  if (!session) return null;
  const owner = session.user.id;
  const currentProfile = profile?.id === session.user.id ? profile : null;
  const providers =
    currentProfile?.providers ??
    (session?.user.app_metadata.providers as
      Array<"apple" | "email" | "facebook" | "google"> | undefined) ??
    [];

  async function signOut() {
    setBusy(true);
    try {
      await accountSession(owner);
      await endPushSession(async () => {
        const { client } = await accountSession(owner);
        const { error } = await client.auth.signOut({ scope: "local" });
        if (error) throw error;
      });
      router.replace("/");
    } catch (error) {
      if (error instanceof PushRemovalError) {
        Alert.alert(
          "ยังไม่ได้ออกจากระบบ",
          "ปิดการแจ้งเตือนของบัญชีนี้บนเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองออกจากระบบอีกครั้ง",
        );
      } else Alert.alert("ออกจากระบบไม่สำเร็จ", "กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  async function requestPasswordChange() {
    setPasswordNotice(null);
    setBusy(true);
    try {
      const { client, session: current } = await accountSession(owner);
      if (!current.user.email) throw new Error("Missing email");
      await clearAuthDestinations();
      const { error } = await client.auth.resetPasswordForEmail(current.user.email, { redirectTo });
      if (error) throw error;
      setPasswordNotice({ owner, text: "เปิดลิงก์ในอีเมลบนอุปกรณ์นี้เพื่อเปลี่ยนรหัสผ่าน" });
    } catch {
      setPasswordNotice({ owner, text: "ส่งลิงก์เปลี่ยนรหัสผ่านไม่ได้ กรุณาลองอีกครั้ง" });
    } finally {
      setBusy(false);
    }
  }

  async function linkIdentity(provider: "apple" | "facebook" | "google") {
    setBusy(true);
    try {
      if (await linkOAuthIdentity(provider)) setReload((value) => value + 1);
    } catch {
      Alert.alert("เชื่อมต่อบัญชีไม่สำเร็จ", "กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    if (!session) return;
    setBusy(true);
    try {
      await accountSession(owner);
      const appleAuthorizationCode = providers.includes("apple")
        ? await getAppleDeletionCode()
        : undefined;
      await endPushSession(
        async () => {
          const client = getSupabaseClient();
          const current = await client?.auth.getSession();
          if (current?.data.session?.user.id === owner) {
            await client?.auth.signOut({ scope: "local" });
          }
        },
        async () => {
          // The confirmation dialog, Apple prompt and push cleanup can all suspend this screen.
          const { session: current } = await accountSession(owner);
          await goalApi.deleteMyAccount(
            { appleAuthorizationCode, confirmation: "DELETE" },
            { headers: { authorization: `Bearer ${current.access_token}` } },
          );
        },
      );
      router.replace("/");
    } catch (error) {
      Alert.alert(
        "ลบบัญชีไม่สำเร็จ",
        error instanceof SessionChanged
          ? "บัญชีที่ใช้งานเปลี่ยนไป กรุณาตรวจสอบบัญชีก่อนยืนยันใหม่"
          : "กรุณาลองใหม่อีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  function confirmDeletion() {
    Alert.alert("ลบบัญชีถาวร?", "เซสชันจะถูกเพิกถอนทันทีและการดำเนินการนี้ย้อนกลับไม่ได้", [
      { style: "cancel", text: "ยกเลิก" },
      { onPress: () => void deleteAccount(), style: "destructive", text: "ลบบัญชี" },
    ]);
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="px-5 pb-10 pt-6"
      >
        <Pressable
          accessibilityLabel="กลับหน้าแรก"
          className="flex-row items-center gap-2 self-start"
          onPress={() => router.replace("/")}
        >
          <ArrowLeft color="#FFD700" height={18} width={18} />
          <Text className="font-label text-lg text-primary">GOAL</Text>
        </Pressable>
        <View className="mt-8 rounded-[28px] border border-border bg-surface p-6">
          <Text className="font-label text-sm tracking-[2px] text-accent">ACCOUNT</Text>
          <Text className="mt-2 font-headline text-4xl text-foreground">
            {currentProfile?.displayName ?? session?.user.email ?? "Loading"}
          </Text>
          {currentProfile?.displayName ? (
            <Text className="mt-1 font-body-thai text-sm text-muted">{currentProfile.email}</Text>
          ) : null}
          {failed && (
            <Pressable className="mt-4" onPress={() => setReload((value) => value + 1)}>
              <Text className="font-body-thai text-primary">โหลดโปรไฟล์ไม่ได้ · ลองใหม่</Text>
            </Pressable>
          )}
          {currentProfile && (
            <ProfileEditor
              key={currentProfile.id}
              profile={currentProfile}
              busy={busy}
              setBusy={setBusy}
              onSaved={setProfile}
            />
          )}
          <Link href="/community" className="mt-4 font-body-thai text-primary">
            รายการโปรดและการแจ้งเตือน →
          </Link>
          {providers.includes("email") &&
            session.user.email &&
            settings.external?.email !== false && (
              <View className="mt-4 gap-2">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void requestPasswordChange()}
                >
                  <Text className="font-body-thai text-primary">เปลี่ยนรหัสผ่าน</Text>
                </Pressable>
                {passwordNotice?.owner === owner && (
                  <Text accessibilityRole="alert" className="font-body-thai text-foreground">
                    {passwordNotice.text}
                  </Text>
                )}
              </View>
            )}
          <View className="mt-4 flex-row items-center gap-2">
            <Link2 color="#9A9381" height={16} width={16} />
            <Text className="font-body-thai text-muted">
              เชื่อมต่อ: {providers.join(", ") || "email"}
            </Text>
          </View>
          <View className="mt-5 flex-row gap-3">
            {identityProviders
              .filter(
                ({ provider }) => settings.external?.[provider] && !providers.includes(provider),
              )
              .map(({ icon: ProviderIcon, label, provider }) => (
                <Pressable
                  className="flex-row items-center gap-2 rounded-xl border border-border px-4 py-3"
                  key={provider}
                  disabled={busy}
                  onPress={() => void linkIdentity(provider)}
                >
                  <ProviderIcon color="#F7F7F7" height={17} width={17} />
                  <Text className="font-label text-foreground">LINK {label}</Text>
                </Pressable>
              ))}
          </View>
          {Platform.OS === "ios" && settings.external?.apple && !providers.includes("apple") && (
            <Pressable
              accessibilityLabel="Link Apple account"
              className="mt-3 h-[52px] flex-row items-center justify-center gap-2 rounded-xl border border-white"
              disabled={busy}
              onPress={() => void linkIdentity("apple")}
            >
              <Apple color="#F7F7F7" fill="#F7F7F7" height={20} width={20} />
              <Text className="font-label text-foreground">LINK APPLE</Text>
            </Pressable>
          )}
          <Pressable
            className="mt-6 flex-row items-center justify-center gap-2 rounded-xl border border-border px-4 py-4"
            disabled={busy}
            onPress={() => void signOut()}
          >
            <LogOut color="#F7F7F7" height={18} width={18} />
            <Text className="font-label text-foreground">SIGN OUT</Text>
          </Pressable>
        </View>
        <View className="mt-5 rounded-[28px] border border-[#FF5D73]/40 bg-surface p-6">
          <Text className="font-headline-thai text-3xl text-[#FF5D73]">ลบบัญชี</Text>
          <Text className="mt-2 font-body-thai leading-6 text-muted">
            ข้อมูลส่วนบุคคลในระบบหลักจะถูกลบภายใน 7 วัน และ backup ภายใน 30 วัน
          </Text>
          <Pressable
            className="mt-5 flex-row items-center justify-center gap-2 rounded-xl bg-[#FF5D73] px-4 py-4"
            disabled={busy}
            accessibilityRole="button"
            onPress={confirmDeletion}
          >
            <Trash2 color="#FFFFFF" height={18} width={18} />
            <Text className="font-label text-white">DELETE ACCOUNT</Text>
          </Pressable>
        </View>
        <LegalLinks />
      </ScrollView>
    </SafeAreaView>
  );
}
