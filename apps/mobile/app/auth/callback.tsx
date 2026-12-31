import { semanticColors } from "@goal-app/design-tokens";
import { Link, router, useLocalSearchParams, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { browserDestination, callbackOwner, exchangeCallback } from "@/lib/auth/oauth";
import {
  consumeRecoveryDestination,
  consumeSignupDestination,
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
  const [state, setState] = useState<"checking" | "invalid" | "recovery">("checking");
  const [recovery, setRecovery] = useState<{ owner: string; destination: Href } | null>(null);
  const destination = recovery?.destination;
  const en =
    typeof destination === "object" &&
    "params" in destination &&
    destination.params?.language === "en";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const mismatch = password !== confirmation;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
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
        if (owner && user && owner !== user.id) throw new Error("Session changed");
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
        if (active) router.replace(destination);
      } catch {
        if (active) setState("invalid");
      }
    }
    void finish();
    return () => {
      active = false;
    };
  }, [code]);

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
      router.replace(recovery.destination);
    } catch {
      setFailed(true);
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
              ลิงก์ไม่ถูกต้องหรือหมดอายุ กรุณาขอลิงก์ใหม่และเปิดบนอุปกรณ์เดิม
            </Text>
            <Link className="font-body-thai text-primary" replace href="/auth">
              กลับไปเข้าสู่ระบบ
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
              onChangeText={setPassword}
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
              failed && (
                <Text className="font-body-thai text-primary">
                  {en
                    ? "Could not change your password. Try again."
                    : "เปลี่ยนรหัสผ่านไม่ได้ กรุณาลองอีกครั้ง"}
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
