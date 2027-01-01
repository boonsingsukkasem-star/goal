import { authNotice, authNoticeCode } from "@goal-app/config";
import { semanticColors } from "@goal-app/design-tokens";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { Apple, ArrowLeft, Facebook, Google } from "iconoir-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuthNotice } from "@/components/auth-notice";
import { continueWithApple } from "@/lib/auth/apple";
import { continueWithOAuth, redirectTo } from "@/lib/auth/oauth";
import {
  authDestination,
  clearAuthDestinations,
  rememberRecoveryDestination,
  rememberResendDestination,
  rememberSignupDestination,
} from "@/lib/auth/signup-destination";
import { getSupabaseClient } from "@/lib/auth/supabase";

import { useAuthSettings } from "@/lib/auth/providers";

const oauthProviders = [
  { icon: Google, label: "GOOGLE", provider: "google" },
  { icon: Facebook, label: "FACEBOOK", provider: "facebook" },
] as const;

export default function AuthScreen() {
  const navigation = useNavigation();
  const settings = useAuthSettings();
  const enabled = oauthProviders.filter(({ provider }) => settings.external?.[provider]);
  const { next, leftId, rightId, language, section } = useLocalSearchParams<{
    section?: string;
    language?: string;
    next?: string;
    leftId?: string;
    rightId?: string;
  }>();
  const en = language === "en";
  const emailLabel = en ? "Email" : "อีเมล";
  const passwordLabel = en ? "Password" : "รหัสผ่าน";
  const signInLabel = en ? "SIGN IN" : "เข้าสู่ระบบ";
  const signupLabel = en ? "CREATE ACCOUNT" : "สมัครสมาชิก";
  const configured = Boolean(getSupabaseClient());
  const [message, setMessage] = useState<{ text: string; success: boolean } | null>(null);
  function showError(text: string) {
    setMessage({ text, success: false });
  }
  function showSent(text: string) {
    setMessage({ text, success: true });
  }
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [signupRequested, setSignUp] = useState(false);
  const emailEnabled = settings.external?.email !== false;
  const signUp = signupRequested && emailEnabled && !settings.disable_signup;
  const appleEnabled = Platform.OS === "ios" && settings.external?.apple === true;
  const [busy, setBusy] = useState(false);

  function previousRoute() {
    const stack = navigation.getState();
    const previous = stack?.routes[stack.index - 1];
    if (previous?.name === "compare") {
      return { name: previous.name, params: { ...previous.params, leftId, rightId } };
    }
    return previous;
  }

  async function run(action: () => Promise<boolean | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const completed = await action();
      if (completed !== false) {
        await clearAuthDestinations();
        if (next === "community" || next === "account" || !router.canGoBack())
          router.replace(authDestination(next, undefined, language, section));
        else router.back();
      }
    } catch (error) {
      showError(
        authNotice(authNoticeCode(error), en) ??
          (en
            ? "Check your details and try again."
            : "ทำรายการไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function passwordAuth(): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("Authentication is not configured");
    if (signUp) {
      if (!displayName.trim()) {
        showError(en ? "Enter a display name." : "กรุณากรอกชื่อที่แสดง");
        return false;
      }
      const destination = authDestination(next, previousRoute(), language, section);
      await clearAuthDestinations();
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        options: { data: { display_name: displayName.trim() }, emailRedirectTo: redirectTo },
        password,
      });
      if (error) throw error;
      if (!data.session) {
        setPassword("");
        await rememberSignupDestination(data.user?.id, destination).catch(() => undefined);
        showSent(
          en
            ? "Open the confirmation link in your email on this device."
            : "กรุณาเปิดลิงก์ยืนยันที่ส่งไปทางอีเมลบนอุปกรณ์นี้",
        );
        return false;
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error?.code === "email_not_confirmed") {
        showError(
          en
            ? "Confirm your email before signing in. Open the original link or request a new one."
            : "กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ โดยเปิดลิงก์เดิมหรือขอลิงก์ใหม่",
        );
        return false;
      }
      if (error) throw error;
    }
    return true;
  }

  async function resendConfirmation() {
    const client = getSupabaseClient();
    if (!client) return false;
    if (!email.trim()) {
      showError(
        en
          ? "Enter your signup email to get a new confirmation link."
          : "กรอกอีเมลที่ใช้สมัครเพื่อรับลิงก์ยืนยันใหม่",
      );
      return false;
    }
    const destination = authDestination(next, previousRoute(), language, section);
    await clearAuthDestinations();
    const { error } = await client.auth
      .resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: redirectTo },
      })
      .catch((error: unknown) => ({ error: error ?? true }));
    if (error) {
      showError(
        authNotice(authNoticeCode(error), en) ??
          (en
            ? "Could not send the confirmation link. Check your email address and try again later."
            : "ส่งลิงก์ยืนยันไม่ได้ กรุณาตรวจสอบอีเมลแล้วลองอีกครั้งในภายหลัง"),
      );
      return false;
    }
    await rememberResendDestination(email, destination).catch(() => undefined);
    setPassword("");
    showSent(
      en
        ? "If your account is unconfirmed, open the email link on this device."
        : "หากบัญชียังไม่ได้ยืนยัน กรุณาเปิดลิงก์ยืนยันในอีเมลบนอุปกรณ์นี้",
    );
    return false;
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="px-5 py-6"
      >
        <Pressable
          accessibilityLabel={en ? "Back" : "กลับ"}
          accessibilityRole="button"
          className="flex-row items-center gap-2 self-start"
          onPress={() =>
            router.canGoBack()
              ? router.back()
              : router.replace(en ? { pathname: "/", params: { language: "en" } } : "/")
          }
        >
          <ArrowLeft color={semanticColors.primary} height={18} width={18} />
          <Text className="font-label text-lg text-primary">GOAL</Text>
        </Pressable>
        <View className="mt-8 rounded-lg border border-border bg-surface p-6">
          <Text
            className={
              en
                ? "font-label text-sm tracking-[2px] text-primary"
                : "font-body-thai text-sm text-primary"
            }
          >
            {en ? "YOUR FOOTBALL" : "สมาชิก Goal"}
          </Text>
          <Text
            className={`mt-2 ${en ? "font-headline" : "font-headline-thai"} text-5xl text-foreground`}
          >
            {signUp ? (en ? "Create account" : "สร้างบัญชี") : en ? "Sign in" : "เข้าสู่ระบบ"}
          </Text>
          {!configured || (!emailEnabled && !enabled.length && !appleEnabled) ? (
            <Text accessibilityRole="alert" className="mt-4 font-body-thai text-destructive">
              {en ? "Sign-in is currently unavailable." : "ระบบบัญชียังไม่พร้อมให้บริการ"}
            </Text>
          ) : (
            emailEnabled && (
              <>
                {signUp && (
                  <TextInput
                    editable={!busy}
                    autoCapitalize="words"
                    maxLength={80}
                    className="mt-6 rounded-sm border border-border bg-background px-4 py-4 font-body-thai text-foreground"
                    onChangeText={setDisplayName}
                    placeholder={en ? "Display name" : "ชื่อที่แสดง"}
                    accessibilityLabel={en ? "Display name" : "ชื่อที่แสดง"}
                    placeholderTextColor={semanticColors.muted}
                    value={displayName}
                  />
                )}
                <TextInput
                  editable={!busy}
                  autoCapitalize="none"
                  autoComplete="email"
                  className="mt-4 rounded-sm border border-border bg-background px-4 py-4 font-body-thai text-foreground"
                  keyboardType="email-address"
                  onChangeText={setEmail}
                  placeholder={emailLabel}
                  accessibilityLabel={emailLabel}
                  placeholderTextColor={semanticColors.muted}
                  value={email}
                />
                <TextInput
                  editable={!busy}
                  autoComplete={signUp ? "new-password" : "current-password"}
                  className="mt-4 rounded-sm border border-border bg-background px-4 py-4 font-body-thai text-foreground"
                  onChangeText={setPassword}
                  placeholder={
                    signUp
                      ? en
                        ? "Password (8+ characters)"
                        : "รหัสผ่านอย่างน้อย 8 ตัวอักษร"
                      : passwordLabel
                  }
                  accessibilityLabel={passwordLabel}
                  placeholderTextColor={semanticColors.muted}
                  secureTextEntry
                  value={password}
                />
                <Pressable
                  accessibilityRole="button"
                  className="mt-4 items-center bg-primary px-4 py-4 disabled:opacity-50"
                  disabled={busy || !password || (signUp && password.length < 8) || !email.trim()}
                  onPress={() => void run(passwordAuth)}
                >
                  <Text
                    className={
                      en
                        ? "font-label text-base text-primary-foreground"
                        : "font-headline-thai text-base text-primary-foreground"
                    }
                  >
                    {signUp ? signupLabel : signInLabel}
                  </Text>
                </Pressable>
                {!signUp && (
                  <Pressable
                    accessibilityRole="button"
                    className="mt-4 self-start"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        if (!email.trim()) {
                          showError(
                            en
                              ? "Enter your email to get a password reset link."
                              : "กรอกอีเมลเพื่อรับลิงก์ตั้งรหัสผ่านใหม่",
                          );
                          return false;
                        }
                        const client = getSupabaseClient();
                        if (!client) return false;
                        const destination = authDestination(
                          next,
                          previousRoute(),
                          language,
                          section,
                        );
                        await clearAuthDestinations();
                        const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
                          redirectTo,
                        });
                        if (error) throw error;
                        setPassword("");
                        await rememberRecoveryDestination(email, destination).catch(
                          () => undefined,
                        );
                        showSent(
                          en
                            ? "If you have an account, open the email link on this device to reset your password."
                            : "หากมีบัญชีนี้ ให้เปิดลิงก์ในอีเมลบนอุปกรณ์นี้เพื่อตั้งรหัสผ่านใหม่",
                        );
                        return false;
                      })
                    }
                  >
                    <Text className="font-body-thai text-primary">
                      {en ? "Forgot password?" : "ลืมรหัสผ่าน"}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  className="mt-4 self-start"
                  disabled={busy}
                  onPress={() => void run(resendConfirmation)}
                >
                  <Text className="font-body-thai text-primary">
                    {en ? "Resend confirmation email" : "ส่งลิงก์ยืนยันอีเมลอีกครั้ง"}
                  </Text>
                </Pressable>
              </>
            )
          )}
          {message && (
            <AuthNotice en={en} success={message.success}>
              {message.text}
            </AuthNotice>
          )}
          {configured && enabled.length > 0 && <View className="my-5 h-px bg-border" />}
          <View className="flex-row gap-3">
            {configured &&
              enabled.map(({ icon: ProviderIcon, label, provider }) => (
                <Pressable
                  accessibilityLabel={`Continue with ${label}`}
                  className="flex-1 flex-row items-center justify-center gap-2 rounded-sm border border-border bg-background px-3 py-4"
                  disabled={busy}
                  key={provider}
                  onPress={() =>
                    void run(async () => {
                      const destination = authDestination(next, previousRoute(), language, section);
                      await clearAuthDestinations();
                      if (await continueWithOAuth(provider, destination)) {
                        router.dismissTo(destination);
                      }
                      return false;
                    })
                  }
                >
                  <ProviderIcon color={semanticColors.foreground} height={18} width={18} />
                  <Text className="font-label text-foreground">{label}</Text>
                </Pressable>
              ))}
          </View>
          {configured && appleEnabled && (
            <Pressable
              accessibilityLabel="Continue with Apple"
              accessibilityRole="button"
              className="mt-3 h-[52px] flex-row items-center justify-center gap-2 rounded-sm bg-foreground"
              disabled={busy}
              onPress={() => void run(continueWithApple)}
            >
              <Apple
                color={semanticColors.onAccent}
                fill={semanticColors.onAccent}
                height={20}
                width={20}
              />
              <Text className="font-label text-accent-foreground">CONTINUE WITH APPLE</Text>
            </Pressable>
          )}
          {busy && <ActivityIndicator className="mt-4" color={semanticColors.primary} />}
          {configured && emailEnabled && !settings.disable_signup && (
            <Pressable
              disabled={busy}
              accessibilityRole="button"
              className="mt-5 items-center"
              onPress={() => {
                setSignUp((value) => !value);
                setPassword("");
                setMessage(null);
              }}
            >
              <Text className="font-body-thai text-primary">
                {signUp
                  ? en
                    ? "Already registered? Sign in"
                    : "มีบัญชีแล้ว? เข้าสู่ระบบ"
                  : en
                    ? "New here? Create an account"
                    : "ยังไม่มีบัญชี? สร้างบัญชี"}
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
