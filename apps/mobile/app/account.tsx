import { authNotice, authNoticeCode } from "@goal-app/config";
import { semanticColors } from "@goal-app/design-tokens";
import { profileAvatarSchema } from "@goal-app/contracts";
import { Link, router, useIsFocused, useLocalSearchParams } from "expo-router";
import { memberRead, memberRequest, type UserProfileDto } from "@goal-app/api-client";
import {
  Apple,
  Facebook,
  Google,
  Link as Link2,
  LogOut,
  Trash as Trash2,
} from "iconoir-react-native";
import { useEffect, useRef, useState } from "react";
import { Alert, Image, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { ScoreShell } from "@/components/score-shell";

import { ProfileEditor } from "@/components/profile-editor";
import { LegalLinks } from "@/components/legal-links";
import { getAppleDeletionCode } from "@/lib/auth/apple";
import { goalApi } from "@/lib/api";
import { linkOAuthIdentity, redirectTo } from "@/lib/auth/oauth";
import { clearAuthDestinations, rememberRecoveryDestination } from "@/lib/auth/signup-destination";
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
  const en = useLocalSearchParams<{ language?: string }>().language === "en";
  const profileRevision = useRef(0);
  const activeOwner = useRef(session?.user.id);
  useEffect(() => {
    activeOwner.current = session?.user.id;
    return () => {
      activeOwner.current = undefined;
    };
  }, [session?.user.id]);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<{ owner: string; text: string } | null>(
    null,
  );
  const [profile, setProfile] = useState<UserProfileDto | null>(null);

  useEffect(() => {
    if (focused && !loading && !session && !busy)
      router.replace({
        pathname: "/auth",
        params: { next: "account", ...(en && { language: "en" }) },
      });
  }, [busy, en, focused, loading, session]);

  useEffect(() => {
    if (!session || !focused) return;
    setFailed(false);
    const revision = ++profileRevision.current;
    const controller = new AbortController();
    void memberRead(controller.signal, async (signal) =>
      goalApi.getMyProfile(await memberRequest(session.user.id, getSupabaseClient(), signal)),
    ).then(
      (value) => {
        if (revision !== profileRevision.current) return;
        if (value.id === session.user.id) setProfile(value);
        else setFailed(true);
      },
      () => {
        if (revision === profileRevision.current) setFailed(true);
      },
    );
    return () => {
      profileRevision.current++;
      controller.abort();
    };
  }, [focused, session, reload]);

  const [failedAvatar, setFailedAvatar] = useState<string>();
  if (!session) return null;
  const owner = session.user.id;
  const currentProfile = profile?.id === session.user.id ? profile : null;
  const avatar = profileAvatarSchema.safeParse(currentProfile?.avatarUrl);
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
      router.replace(en ? { pathname: "/", params: { language: "en" } } : "/");
    } catch (error) {
      if (error instanceof PushRemovalError) {
        Alert.alert(
          en ? "Still signed in" : "ยังไม่ได้ออกจากระบบ",
          en
            ? "Could not turn off notifications for this account. Check your connection and try signing out again."
            : "ปิดการแจ้งเตือนของบัญชีนี้บนเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองออกจากระบบอีกครั้ง",
        );
      } else
        Alert.alert(
          en ? "Could not sign out" : "ออกจากระบบไม่สำเร็จ",
          en ? "Please try again." : "กรุณาลองใหม่อีกครั้ง",
        );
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
      await rememberRecoveryDestination(
        current.user.email,
        en
          ? {
              pathname: "/account",
              params: { language: "en" },
            }
          : "/account",
      ).catch(() => undefined);
      setPasswordNotice({
        owner,
        text: en
          ? "Open the email link on this device to change your password."
          : "เปิดลิงก์ในอีเมลบนอุปกรณ์นี้เพื่อเปลี่ยนรหัสผ่าน",
      });
    } catch (error) {
      setPasswordNotice({
        owner,
        text:
          authNotice(authNoticeCode(error), en) ??
          (en
            ? "Could not send the password reset link. Try again."
            : "ส่งลิงก์เปลี่ยนรหัสผ่านไม่ได้ กรุณาลองอีกครั้ง"),
      });
    } finally {
      setBusy(false);
    }
  }

  async function linkIdentity(provider: "apple" | "facebook" | "google") {
    setBusy(true);
    try {
      await accountSession(owner);
      if (await linkOAuthIdentity(provider, en)) {
        await accountSession(owner);
        setReload((value) => value + 1);
      }
    } catch {
      Alert.alert(
        en ? "Could not link this account" : "เชื่อมต่อบัญชีไม่สำเร็จ",
        en ? "Please try again." : "กรุณาลองใหม่อีกครั้ง",
      );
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
      router.replace(en ? { pathname: "/", params: { language: "en" } } : "/");
    } catch (error) {
      Alert.alert(
        en ? "Could not delete your account" : "ลบบัญชีไม่สำเร็จ",
        error instanceof SessionChanged
          ? en
            ? "Your account has changed. Check the current account before confirming again."
            : "บัญชีที่ใช้งานเปลี่ยนไป กรุณาตรวจสอบบัญชีก่อนยืนยันใหม่"
          : en
            ? "Please try again."
            : "กรุณาลองใหม่อีกครั้ง",
      );
    } finally {
      setBusy(false);
    }
  }

  function confirmDeletion() {
    Alert.alert(
      en ? "Permanently delete your account?" : "ลบบัญชีถาวร?",
      en
        ? "All sessions will end immediately. This action cannot be undone."
        : "เซสชันจะถูกเพิกถอนทันทีและการดำเนินการนี้ย้อนกลับไม่ได้",
      [
        { style: "cancel", text: en ? "Cancel" : "ยกเลิก" },
        {
          onPress: () => void deleteAccount(),
          style: "destructive",
          text: en ? "Delete account" : "ลบบัญชี",
        },
      ],
    );
  }

  return (
    <ScoreShell active="/account" en={en}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="px-5 pb-10 pt-6"
      >
        <View className="rounded-lg border border-border bg-surface p-6">
          <Text
            className={
              en
                ? "font-label text-sm tracking-[2px] text-accent"
                : "font-body-thai text-sm text-accent"
            }
          >
            {en ? "ACCOUNT" : "บัญชีผู้ใช้"}
          </Text>
          {avatar.success && failedAvatar !== avatar.data && (
            <Image
              accessibilityLabel={en ? "Profile photo" : "รูปโปรไฟล์"}
              className="mt-4 size-20 rounded-lg bg-surface-elevated"
              onError={() => setFailedAvatar(avatar.data)}
              source={{ uri: avatar.data }}
            />
          )}
          <Text className="mt-2 font-headline-thai text-4xl text-foreground">
            {currentProfile?.displayName ?? session?.user.email ?? (en ? "Loading" : "กำลังโหลด")}
          </Text>
          {currentProfile?.displayName ? (
            <Text className="mt-1 font-body-thai text-sm text-muted">{currentProfile.email}</Text>
          ) : null}
          {failed && (
            <Pressable
              accessibilityRole="button"
              className="mt-4"
              onPress={() => setReload((value) => value + 1)}
            >
              <Text className="font-body-thai text-primary">
                {en ? "Could not load your profile · Retry" : "โหลดโปรไฟล์ไม่ได้ · ลองใหม่"}
              </Text>
            </Pressable>
          )}
          {currentProfile && (
            <ProfileEditor
              key={currentProfile.id}
              profile={currentProfile}
              busy={busy}
              setBusy={setBusy}
              en={en}
              onSaved={(updated, language) => {
                if (activeOwner.current !== updated.id) return;
                profileRevision.current++;
                setFailed(false);
                setProfile(updated);
                if (language && focused) router.setParams({ language });
              }}
            />
          )}
          <Link
            href={en ? { pathname: "/community", params: { language: "en" } } : "/community"}
            className="mt-4 font-body-thai text-primary"
          >
            {en ? "Favorites and notifications →" : "รายการโปรดและการแจ้งเตือน →"}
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
                  <Text className="font-body-thai text-primary">
                    {en ? "Change password" : "เปลี่ยนรหัสผ่าน"}
                  </Text>
                </Pressable>
                {passwordNotice?.owner === owner && (
                  <Text accessibilityRole="alert" className="font-body-thai text-foreground">
                    {passwordNotice.text}
                  </Text>
                )}
              </View>
            )}
          <View className="mt-4 flex-row items-center gap-2">
            <Link2 color={semanticColors.muted} height={16} width={16} />
            <Text className="font-body-thai text-muted">
              {en ? "Linked accounts" : "เชื่อมต่อ"} ·{" "}
              {providers.map((p) => (!en && p === "email" ? "อีเมล" : p)).join(", ") ||
                (en ? "email" : "อีเมล")}
            </Text>
          </View>
          <View className="mt-5 flex-row gap-3">
            {identityProviders
              .filter(
                ({ provider }) => settings.external?.[provider] && !providers.includes(provider),
              )
              .map(({ icon: ProviderIcon, label, provider }) => (
                <Pressable
                  className="flex-row items-center gap-2 rounded-sm border border-border px-4 py-3"
                  key={provider}
                  disabled={busy}
                  onPress={() => void linkIdentity(provider)}
                >
                  <ProviderIcon color={semanticColors.foreground} height={17} width={17} />
                  <Text className="font-label text-foreground">LINK {label}</Text>
                </Pressable>
              ))}
          </View>
          {Platform.OS === "ios" && settings.external?.apple && !providers.includes("apple") && (
            <Pressable
              accessibilityLabel="Link Apple account"
              className="mt-3 h-[52px] flex-row items-center justify-center gap-2 rounded-sm border border-foreground"
              disabled={busy}
              onPress={() => void linkIdentity("apple")}
            >
              <Apple
                color={semanticColors.foreground}
                fill={semanticColors.foreground}
                height={20}
                width={20}
              />
              <Text className="font-label text-foreground">LINK APPLE</Text>
            </Pressable>
          )}
          <Pressable
            className="mt-6 flex-row items-center justify-center gap-2 rounded-sm border border-border px-4 py-4"
            disabled={busy}
            accessibilityRole="button"
            onPress={() => void signOut()}
          >
            <LogOut color={semanticColors.foreground} height={18} width={18} />
            <Text
              className={en ? "font-label text-foreground" : "font-headline-thai text-foreground"}
            >
              {en ? "SIGN OUT" : "ออกจากระบบ"}
            </Text>
          </Pressable>
        </View>
        <View className="mt-5 rounded-lg border border-destructive/40 bg-surface p-6">
          <Text className="font-headline-thai text-3xl text-destructive">
            {en ? "Delete account" : "ลบบัญชี"}
          </Text>
          <Text className="mt-2 font-body-thai leading-6 text-muted">
            {en
              ? "Personal data will be removed from active systems within 7 days and backups within 30 days."
              : "ข้อมูลส่วนบุคคลในระบบหลักจะถูกลบภายใน 7 วัน และข้อมูลสำรองภายใน 30 วัน"}
          </Text>
          <Pressable
            className="mt-5 flex-row items-center justify-center gap-2 rounded-sm bg-destructive px-4 py-4"
            disabled={busy}
            accessibilityRole="button"
            onPress={confirmDeletion}
          >
            <Trash2 color={semanticColors.onAccent} height={18} width={18} />
            <Text
              className={
                en
                  ? "font-label text-accent-foreground"
                  : "font-headline-thai text-accent-foreground"
              }
            >
              {en ? "DELETE ACCOUNT" : "ลบบัญชี"}
            </Text>
          </Pressable>
        </View>
        <LegalLinks en={en} />
      </ScrollView>
    </ScoreShell>
  );
}
