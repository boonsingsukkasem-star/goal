import { ApiRequestError } from "@goal-app/api-client";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { goalApi } from "@/lib/api";
import { secureSessionStorage } from "@/lib/auth/secure-storage";

const deviceStorageKey = "push-device-id";
const pendingDeviceKey = "push-device-id-pending";

export class PushRemovalError extends Error {}

type PushRegistrationResult =
  "registered" | "delivery-unavailable" | "denied" | "unsupported" | "signing-out";

interface PushRegistrarDependencies {
  createAndroidChannel: () => Promise<unknown>;
  getPermission: () => Promise<{ granted: boolean }>;
  getToken: () => Promise<string>;
  platform: string;
  registerDevice: (input: {
    expoPushToken: string;
    platform: "ios" | "android";
    timezone: string;
  }) => Promise<{ device: { id: string }; deliveryConfigured?: boolean }>;
  removeDevice: (deviceId: string) => Promise<unknown>;
  requestPermission: () => Promise<{ granted: boolean }>;
  storage: Pick<typeof secureSessionStorage, "getItem" | "setItem" | "removeItem">;
  timezone: () => string;
}

export function createPushRegistrar(dependencies: PushRegistrarDependencies) {
  let registration: Promise<PushRegistrationResult> | null = null;
  let ending: Promise<void> | null = null;
  let promptRequested = false;

  async function disableDevice(id: string) {
    try {
      await dependencies.removeDevice(id);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404 && error.code === "NOT_FOUND")
        return;
      throw new PushRemovalError("Could not disable push on the server", { cause: error });
    }
  }

  // Keep both IDs until the server has confirmed removal of the old token.
  async function finishRotation(next: string) {
    const previous = await dependencies.storage.getItem(deviceStorageKey);
    if (previous && previous !== next) await disableDevice(previous);
    await dependencies.storage.setItem(deviceStorageKey, next);
    await dependencies.storage.removeItem(pendingDeviceKey);
  }

  async function registerOnce(): Promise<PushRegistrationResult> {
    if (dependencies.platform !== "ios" && dependencies.platform !== "android")
      return "unsupported";
    if (dependencies.platform === "android") await dependencies.createAndroidChannel();
    const current = await dependencies.getPermission();
    const permission =
      current.granted || !promptRequested ? current : await dependencies.requestPermission();
    if (!permission.granted) return "denied";
    const pendingId = await dependencies.storage.getItem(pendingDeviceKey);
    if (pendingId) await finishRotation(pendingId);
    const response = await dependencies.registerDevice({
      expoPushToken: await dependencies.getToken(),
      platform: dependencies.platform,
      timezone: dependencies.timezone(),
    });
    const id = response.device.id;
    if ((await dependencies.storage.getItem(deviceStorageKey)) !== id) {
      await dependencies.storage.setItem(pendingDeviceKey, id);
      await finishRotation(id);
    }
    return response.deliveryConfigured === false ? "delivery-unavailable" : "registered";
  }

  function register(requestPermission: boolean): Promise<PushRegistrationResult> {
    if (ending) return Promise.resolve("signing-out");
    promptRequested ||= requestPermission;
    registration ??= registerOnce().finally(() => {
      promptRequested = false;
      registration = null;
    });
    return registration;
  }

  function endSession(signOut: () => Promise<void>, deleteAccount?: () => Promise<void>) {
    if (ending) return ending;
    ending = (async () => {
      await registration?.catch(() => undefined);
      if (deleteAccount) {
        // Deleting the auth user cascades to all devices and revokes API access.
        await deleteAccount();
        await Promise.all(
          [deviceStorageKey, pendingDeviceKey].map((key) =>
            dependencies.storage.removeItem(key).catch(() => undefined),
          ),
        );
      } else {
        for (const key of [deviceStorageKey, pendingDeviceKey]) {
          const id = await dependencies.storage.getItem(key);
          if (!id) continue;
          await disableDevice(id);
          await dependencies.storage.removeItem(key);
        }
      }
      await signOut();
    })().finally(() => {
      ending = null;
    });
    return ending;
  }

  return { register, endSession };
}

const registrar = createPushRegistrar({
  createAndroidChannel: () =>
    Notifications.setNotificationChannelAsync("match-updates", {
      importance: Notifications.AndroidImportance.HIGH,
      name: "Match updates",
      sound: "default",
    }),
  getPermission: () => Notifications.getPermissionsAsync(),
  getToken: async () => {
    const projectId =
      Constants.easConfig?.projectId ??
      (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ??
      process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    if (!projectId) throw new Error("EAS project ID is not configured");
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  },
  platform: Platform.OS,
  registerDevice: (input) => goalApi.registerPushDevice(input),
  removeDevice: (deviceId) => goalApi.removePushDevice(deviceId),
  requestPermission: () => Notifications.requestPermissionsAsync(),
  storage: secureSessionStorage,
  timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Bangkok",
});

export function registerPushAfterFollow(): Promise<PushRegistrationResult> {
  return registrar.register(true);
}

export function refreshPushRegistrationIfGranted(): Promise<PushRegistrationResult> {
  return registrar.register(false);
}

export const endPushSession = registrar.endSession;
