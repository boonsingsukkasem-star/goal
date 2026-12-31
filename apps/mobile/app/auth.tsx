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
  const { next, leftId, rightId, language } = useLocalSearchParams<{
    language?: string;
    next?: string;
    leftId?: string;
    rightId?: string;
  }>();
  const configured = Boolean(getSupabaseClient());
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [signUp, setSignUp] = useState(false);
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
    setMessage("");
    try {
      const completed = await action();
      if (completed !== false) {
        await clearAuthDestinations();
        if (next === "community") router.replace(authDestination(next, undefined, language));
        else if (next === "account" || !router.canGoBack()) router.replace("/account");
        else router.back();
      }
    } catch {
      setMessage("ทำรายการไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  async function passwordAuth(): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("Authentication is not configured");
    if (signUp) {
      const destination = authDestination(next, previousRoute(), language);
      await clearAuthDestinations();
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        options: { data: { display_name: displayName.trim() }, emailRedirectTo: redirectTo },
        password,
      });
      if (error) throw error;
      if (!data.session) {
        await rememberSignupDestination(data.user?.id, destination).catch(() => undefined);
        setMessage("กรุณาเปิดลิงก์ยืนยันที่ส่งไปทางอีเมลบนอุปกรณ์นี้");
        return false;
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error?.code === "email_not_confirmed") {
        setMessage("กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ โดยเปิดลิงก์เดิมหรือขอลิงก์ใหม่");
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
      setMessage("กรอกอีเมลที่ใช้สมัครเพื่อรับลิงก์ยืนยันใหม่");
      return false;
    }
    const destination = authDestination(next, previousRoute(), language);
    await clearAuthDestinations();
    const { error } = await client.auth
      .resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: redirectTo },
      })
      .catch(() => ({ error: true }));
    if (error) {
      setMessage("ส่งลิงก์ยืนยันไม่ได้ กรุณาตรวจสอบอีเมลแล้วลองอีกครั้งในภายหลัง");
      return false;
    }
    await rememberResendDestination(email, destination).catch(() => undefined);
    setMessage("หากบัญชียังไม่ได้ยืนยัน กรุณาเปิดลิงก์ยืนยันในอีเมลบนอุปกรณ์นี้");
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
          accessibilityLabel="กลับ"
          accessibilityRole="button"
          className="flex-row items-center gap-2 self-start"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        >
          <ArrowLeft color={semanticColors.primary} height={18} width={18} />
          <Text className="font-label text-lg text-primary">GOAL</Text>
        </Pressable>
        <View className="mt-8 rounded-lg border border-border bg-surface p-6">
          <Text className="font-label text-sm tracking-[2px] text-accent">YOUR FOOTBALL</Text>
          <Text className="mt-2 font-headline-thai text-5xl text-foreground">
            {signUp ? "สร้างบัญชี" : "เข้าสู่ระบบ"}
          </Text>
          {!configured ? (
            <Text className="mt-4 font-body-thai text-primary">ระบบบัญชียังไม่พร้อมให้บริการ</Text>
          ) : (
            settings.external?.email !== false && (
              <>
                {signUp && (
                  <TextInput
                    autoCapitalize="words"
                    className="mt-6 rounded-sm border border-border bg-background px-4 py-4 font-body-thai text-foreground"
                    onChangeText={setDisplayName}
                    placeholder="ชื่อที่แสดง"
                    placeholderTextColor={semanticColors.muted}
                    value={displayName}
                  />
                )}
                <TextInput
                  autoCapitalize="none"
                  autoComplete="email"
                  className="mt-4 rounded-sm border border-border bg-background px-4 py-4 font-body text-foreground"
                  keyboardType="email-address"
                  onChangeText={setEmail}
                  placeholder="Email"
                  placeholderTextColor={semanticColors.muted}
                  value={email}
                />
                <TextInput
                  autoComplete={signUp ? "new-password" : "current-password"}
                  className="mt-4 rounded-sm border border-border bg-background px-4 py-4 font-body text-foreground"
                  onChangeText={setPassword}
                  placeholder="Password (8+ characters)"
                  placeholderTextColor={semanticColors.muted}
                  secureTextEntry
                  value={password}
                />
                <Pressable
                  className="mt-4 items-center rounded-sm bg-primary px-4 py-4"
                  disabled={busy || !password || (signUp && password.length < 8) || !email.trim()}
                  onPress={() => void run(passwordAuth)}
                >
                  <Text className="font-label text-base text-primary-foreground">
                    {signUp ? "CREATE ACCOUNT" : "SIGN IN"}
                  </Text>
                </Pressable>
                {!signUp && (
                  <Pressable
                    className="mt-4 self-start"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        if (!email.trim()) {
                          setMessage("กรอกอีเมลเพื่อรับลิงก์ตั้งรหัสผ่านใหม่");
                          return false;
                        }
                        const client = getSupabaseClient();
                        if (!client) return false;
                        const destination = authDestination(next, previousRoute(), language);
                        await clearAuthDestinations();
                        const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
                          redirectTo,
                        });
                        if (error) throw error;
                        await rememberRecoveryDestination(email, destination).catch(
                          () => undefined,
                        );
                        setMessage(
                          "หากมีบัญชีนี้ ให้เปิดลิงก์ในอีเมลบนอุปกรณ์นี้เพื่อตั้งรหัสผ่านใหม่",
                        );
                        return false;
                      })
                    }
                  >
                    <Text className="font-body-thai text-primary">ลืมรหัสผ่าน</Text>
                  </Pressable>
                )}
                <Pressable
                  className="mt-4 self-start"
                  disabled={busy}
                  onPress={() => void run(resendConfirmation)}
                >
                  <Text className="font-body-thai text-primary">ส่งลิงก์ยืนยันอีเมลอีกครั้ง</Text>
                </Pressable>
              </>
            )
          )}
          {message ? (
            <Text accessibilityRole="alert" className="mt-4 font-body-thai text-primary">
              {message}
            </Text>
          ) : null}
          {enabled.length > 0 && <View className="my-5 h-px bg-border" />}
          <View className="flex-row gap-3">
            {enabled.map(({ icon: ProviderIcon, label, provider }) => (
              <Pressable
                accessibilityLabel={`Continue with ${label}`}
                className="flex-1 flex-row items-center justify-center gap-2 rounded-sm border border-border bg-background px-3 py-4"
                disabled={busy}
                key={provider}
                onPress={() =>
                  void run(async () => {
                    const destination = authDestination(next, previousRoute(), language);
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
          {Platform.OS === "ios" && settings.external?.apple && (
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
          {configured && settings.external?.email !== false && !settings.disable_signup && (
            <Pressable
              disabled={busy}
              className="mt-5 items-center"
              onPress={() => {
                setSignUp((value) => !value);
                setMessage("");
              }}
            >
              <Text className="font-body-thai text-accent">
                {signUp ? "มีบัญชีแล้ว? เข้าสู่ระบบ" : "ยังไม่มีบัญชี? สร้างบัญชี"}
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
