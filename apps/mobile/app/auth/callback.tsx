import { authNotice, authNoticeCode } from "@goal-app/config";
import { semanticColors } from "@goal-app/design-tokens";
import {
  Link,
  router,
  useLocalSearchParams,
  useNavigation,
  type Href,
  type NativeStackNavigationProp,
} from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { browserDestination, callbackOwner, exchangeCallback, redirectTo } from "@/lib/auth/oauth";
import { authHref } from "@/lib/football-links";
import {
  consumeRecoveryDestination,
  consumeSignupDestination,
  pendingEmailRetry,
} from "@/lib/auth/signup-destination";
import { getSupabaseClient } from "@/lib/auth/supabase";

export default function AuthCallback() {
  const params = useLocalSearchParams<{ code?: string; error?: string; error_code?: string }>();
  const code =
    params.error !== undefined || params.error_code !== undefined || typeof params.code !== "string"
      ? undefined
      : params.code;
  return <CallbackForm key={code} code={code} />;
}

function CallbackForm({ code }: { code?: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const finishEmail = useCallback(
    (target: Href) => {
      if (!navigation.isFocused()) return;
      const stack = navigation.getState();
      if (!stack || stack.index === 0) {
        router.replace(target);
        return;
      }
      // On a warm link the callback sits above the sign-in form. Neither
      // screen should be reachable with Back after a successful exchange.
      const history = stack.routes
        .slice(0, stack.index)
        .filter(({ name }) => name !== "auth" && name !== "auth/callback")
        .map(({ key, name, params, path }) => ({ key, name, params, path }));
      const name = (typeof target === "string" ? target : target.pathname).slice(1);
      const params = typeof target === "string" ? undefined : target.params;
      const previous = history.at(-1);
      const id = name.match(/\[(\w+)\]$/)?.[1];
      const prior: Record<string, unknown> = { ...previous?.params };
      const current: Record<string, unknown> = { ...params };
      if (previous?.name === name && (!id || String(prior[id]) === String(current[id]))) {
        history.pop();
      }
      navigation.reset({ index: history.length, routes: [...history, { name, params }] });
    },
    [navigation],
  );
  const [retry, setRetry] = useState<Awaited<ReturnType<typeof pendingEmailRetry>>>(null);
  const [state, setState] = useState<"checking" | "invalid" | "recovery">("checking");
  const [recovery, setRecovery] = useState<{ owner: string; destination: Href } | null>(null);
  const destination = recovery?.destination;
  const en =
    retry?.en ??
    (typeof destination === "object" &&
      "params" in destination &&
      destination.params?.language === "en");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const mismatch = password !== confirmation;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    async function finish() {
      try {
        if (!code) throw new Error("Invalid link");
        const exchange = exchangeCallback(code);
        // Claim navigation before awaiting the shared exchange or reading the session.
        const browser = browserDestination(code);
        const recovering = await exchange;
        if (!active) return;
        const session = await getSupabaseClient()
          ?.auth.getSession()
          .catch(() => undefined);
        if (!active) return;
        const user = session?.data.session?.user;
        const owner = callbackOwner(code);
        if (owner && user && owner !== user.id) {
          setState("invalid");
          return;
        }
        if (recovering) {
          if (!user) throw new Error("Recovery session unavailable");
          const destination = await consumeRecoveryDestination(user.email);
          if (active) {
            setRecovery({ owner: user.id, destination });
            setState("recovery");
          }
          return;
        }
        if (browser) {
          router.dismissTo(user ? browser : "/account");
          return;
        }
        const destination = await consumeSignupDestination(user?.id, user?.email);
        if (active) finishEmail(destination);
      } catch {
        const pending = await pendingEmailRetry();
        if (active) {
          setRetry(pending);
          setState("invalid");
        }
      }
    }
    void finish();
    return () => {
      active = false;
    };
  }, [code, finishEmail]);

  async function save() {
    const client = getSupabaseClient();
    if (!client) return;
    setBusy(true);
    try {
      const session = await client.auth.getSession();
      if (!recovery || session.data.session?.user.id !== recovery.owner) {
        setState("invalid");
        return;
      }
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      finishEmail(recovery.destination);
    } catch (error) {
      setFailure(
        authNotice(authNoticeCode(error), en) ??
          (en
            ? "Could not change your password. Try again."
            : "เปลี่ยนรหัสผ่านไม่ได้ กรุณาลองอีกครั้ง"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="gap-4 px-6 py-10"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {state === "checking" ? (
          <ActivityIndicator color={semanticColors.primary} />
        ) : state === "invalid" ? (
          <>
            <Text className="font-body-thai text-foreground">
              {en
                ? "This link is invalid or expired. Request a new one and open it on this device."
                : "ลิงก์ไม่ถูกต้องหรือหมดอายุ กรุณาขอลิงก์ใหม่และเปิดบนอุปกรณ์เดิม"}
            </Text>
            {retry && <RetryEmail retry={retry} />}
            <Link className="font-body-thai text-primary" replace href={authHref(en)}>
              {en ? "Back to sign in" : "กลับไปเข้าสู่ระบบ"}
            </Link>
          </>
        ) : (
          <>
            <Text className="font-headline-thai text-3xl text-foreground">
              {en ? "Reset password" : "ตั้งรหัสผ่านใหม่"}
            </Text>
            <TextInput
              className="rounded-sm border border-border p-4 font-body-thai text-foreground"
              autoComplete="new-password"
              editable={!busy}
              secureTextEntry
              placeholder={en ? "New password (8+ characters)" : "รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร"}
              placeholderTextColor={semanticColors.muted}
              onChangeText={(value) => {
                setFailure("");
                setPassword(value);
              }}
              value={password}
            />
            <TextInput
              className="rounded-sm border border-border p-4 font-body-thai text-foreground"
              autoComplete="new-password"
              editable={!busy}
              secureTextEntry
              placeholder={en ? "Confirm new password" : "ยืนยันรหัสผ่านใหม่"}
              placeholderTextColor={semanticColors.muted}
              onChangeText={setConfirmation}
              value={confirmation}
            />
            {confirmation.length > 0 && mismatch ? (
              <Text accessibilityLiveRegion="polite" className="font-body-thai text-primary">
                {en ? "Passwords do not match." : "รหัสผ่านไม่ตรงกัน"}
              </Text>
            ) : (
              !!failure && (
                <Text accessibilityRole="alert" className="font-body-thai text-primary">
                  {failure}
                </Text>
              )
            )}
            <Pressable
              disabled={busy || password.length < 8 || mismatch}
              className="items-center rounded-sm bg-primary p-4 disabled:opacity-50"
              onPress={() => void save()}
            >
              <Text className="font-body-thai text-primary-foreground">
                {en ? "Save password" : "บันทึกรหัสผ่าน"}
              </Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function RetryEmail({
  retry,
}: {
  retry: NonNullable<Awaited<ReturnType<typeof pendingEmailRetry>>>;
}) {
  const { en, recovery } = retry;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState("");
  async function send() {
    const address = email.trim();
    if (!address || busy) return;
    setBusy(true);
    setFailure("");
    try {
      const client = getSupabaseClient();
      if (!client) throw new Error("Unavailable");
      const { error } = recovery
        ? await client.auth.resetPasswordForEmail(address, { redirectTo })
        : await client.auth.resend({
            type: "signup",
            email: address,
            options: { emailRedirectTo: redirectTo },
          });
      if (error) throw error;
      await retry.renew().catch(() => undefined);
      setSent(true);
    } catch (error) {
      setFailure(
        authNotice(authNoticeCode(error), en) ??
          (en
            ? "Could not send the link. Try again later."
            : "ส่งลิงก์ไม่ได้ กรุณาลองอีกครั้งในภายหลัง"),
      );
    } finally {
      setBusy(false);
    }
  }
  if (sent)
    return (
      <Text accessibilityLiveRegion="polite" className="font-body-thai text-foreground">
        {en
          ? "Check your email. Open the new link on this device if it arrives."
          : "ตรวจสอบอีเมลของคุณ หากได้รับลิงก์ใหม่ ให้เปิดบนอุปกรณ์นี้"}
      </Text>
    );
  return (
    <>
      <TextInput
        editable={!busy}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        className="rounded-sm border border-border bg-surface p-4 font-body text-foreground"
        placeholder="Email"
        accessibilityLabel="Email"
        placeholderTextColor={semanticColors.muted}
        value={email}
        onChangeText={setEmail}
      />
      {!!failure && (
        <Text accessibilityRole="alert" className="font-body-thai text-primary">
          {failure}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={busy || !email.trim()}
        onPress={() => void send()}
        className="items-center rounded-sm bg-primary p-4 disabled:opacity-50"
      >
        {busy ? (
          <ActivityIndicator color={semanticColors.onPrimary} />
        ) : (
          <Text className="font-body-thai text-primary-foreground">
            {recovery
              ? en
                ? "Send new reset link"
                : "ส่งลิงก์ตั้งรหัสผ่านใหม่"
              : en
                ? "Resend confirmation email"
                : "ส่งลิงก์ยืนยันอีเมลอีกครั้ง"}
          </Text>
        )}
      </Pressable>
    </>
  );
}
