import { Anton_400Regular } from "@expo-google-fonts/anton/400Regular";
import { HankenGrotesk_400Regular } from "@expo-google-fonts/hanken-grotesk/400Regular";
import { HankenGrotesk_600SemiBold } from "@expo-google-fonts/hanken-grotesk/600SemiBold";
import { JetBrainsMono_600SemiBold } from "@expo-google-fonts/jetbrains-mono/600SemiBold";
import { NotoSansThai_400Regular } from "@expo-google-fonts/noto-sans-thai/400Regular";
import { NotoSansThai_700Bold } from "@expo-google-fonts/noto-sans-thai/700Bold";
import { semanticColors } from "@goal-app/design-tokens";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { Link, Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { cssInterop } from "nativewind";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { AuthProvider, useAuth } from "@/lib/auth/auth-context";
import { refreshPushRegistrationIfGranted } from "@/lib/notifications/register";
import { NotificationLifecycle } from "@/lib/notifications/notification-lifecycle";

import "../global.css";

void SplashScreen.preventAutoHideAsync();

if (Platform.OS !== "web") {
  // Expo Router handles className on web. Native text links need resolved styles.
  cssInterop(Link, { className: "style" });
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

function PushRegistrationLifecycle() {
  const { session } = useAuth();
  const userId = session?.user.id;

  useEffect(() => {
    if (!userId || Platform.OS === "web") return;
    const refresh = () => void refreshPushRegistrationIfGranted(userId).catch(() => undefined);
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active")
        void refreshPushRegistrationIfGranted(userId, "resume").catch(() => undefined);
    });
    return () => subscription.remove();
  }, [userId]);

  return null;
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Anton_400Regular,
    JetBrainsMono_600SemiBold,
    HankenGrotesk_400Regular,
    HankenGrotesk_600SemiBold,
    NotoSansThai_400Regular,
    NotoSansThai_700Bold,
  });

  useEffect(() => {
    if (loaded || error) {
      void SplashScreen.hideAsync();
    }
  }, [error, loaded]);

  if (!loaded && !error) return null;

  return (
    <AuthProvider>
      <StatusBar style="light" />
      <PushRegistrationLifecycle />
      <NotificationLifecycle />
      <Stack
        screenOptions={{
          animation: "fade",
          contentStyle: { backgroundColor: semanticColors.background },
          headerShown: false,
        }}
      />
    </AuthProvider>
  );
}
