import { ApiRequestError } from "@goal-app/api-client";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { goalApi } from "@/lib/api";
import { secureSessionStorage } from "@/lib/auth/secure-storage";
import { getSupabaseClient } from "@/lib/auth/supabase";

const deviceStorageKey = "push-device-id";
const pendingDeviceKey = "push-device-id-pending";
// The Expo token belongs to this installation, but each account chooses whether to use it.
const disabledKey = (userId: string) => `push-disabled.${userId}`;

export class PushRemovalError extends Error {}
// Retiring a previous token during registration must not prompt the user to opt out.
class PushDeactivationError extends PushRemovalError {}

type PushRegistrationResult =
  "registered" | "delivery-unavailable" | "denied" | "disabled" | "unsupported" | "signing-out";
type PushStatus = PushRegistrationResult | "checking" | "failed" | "removal-failed";
type RegistrationIntent = "refresh" | "follow" | "enable";

interface PushRegistrarDependencies {
  createAndroidChannel: () => Promise<unknown>;
  getPermission: () => Promise<{ granted: boolean }>;
  getToken: () => Promise<string>;
  getUserId: () => Promise<string | undefined>;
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
  let registration: { userId: string; result: Promise<PushRegistrationResult> } | null = null;
  let disabling: { userId: string; result: Promise<void> } | null = null;
  let current: { userId: string; status: PushStatus } | null = null;
  const listeners = new Set<() => void>();
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
  function status(userId: string): PushStatus {
    return current?.userId === userId ? current.status : "checking";
  }
  function publish(userId: string, status: PushStatus) {
    current = { userId, status };
    for (const listener of listeners) listener();
  }
  let ending: Promise<void> | null = null;
  let promptRequested = false;

  async function disableDevice(id: string, RemovalError = PushRemovalError) {
    try {
      await dependencies.removeDevice(id);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404 && error.code === "NOT_FOUND")
        return;
      throw new RemovalError("Could not disable push on the server", { cause: error });
    }
  }

  async function removeTrackedDevices() {
    for (const key of [deviceStorageKey, pendingDeviceKey]) {
      const id = await dependencies.storage.getItem(key);
      if (!id) continue;
      await disableDevice(id, PushDeactivationError);
      await dependencies.storage.removeItem(key);
    }
  }

  // Keep both IDs until the server has confirmed removal of the old token.
  async function finishRotation(next: string) {
    const previous = await dependencies.storage.getItem(deviceStorageKey);
    if (previous && previous !== next) await disableDevice(previous);
    await dependencies.storage.setItem(deviceStorageKey, next);
    await dependencies.storage.removeItem(pendingDeviceKey);
  }

  async function registerOnce(
    userId: string,
    intent: RegistrationIntent,
  ): Promise<PushRegistrationResult> {
    if (dependencies.platform !== "ios" && dependencies.platform !== "android")
      return "unsupported";
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    if (await dependencies.storage.getItem(disabledKey(userId))) {
      if (intent !== "enable") {
        await removeTrackedDevices();
        return "disabled";
      }
      await dependencies.storage.removeItem(disabledKey(userId));
    }
    if (dependencies.platform === "android") await dependencies.createAndroidChannel();
    const current = await dependencies.getPermission();
    const permission =
      current.granted || !promptRequested ? current : await dependencies.requestPermission();
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    if (!permission.granted) {
      await removeTrackedDevices();
      return "denied";
    }
    const pendingId = await dependencies.storage.getItem(pendingDeviceKey);
    if (pendingId) await finishRotation(pendingId);
    const expoPushToken = await dependencies.getToken();
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    const response = await dependencies.registerDevice({
      expoPushToken,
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

  function register(userId: string, intent: RegistrationIntent): Promise<PushRegistrationResult> {
    if (ending) return Promise.resolve("signing-out");
    if (disabling) {
      if (disabling.userId === userId) return disabling.result.then(() => "disabled");
      return disabling.result.catch(() => undefined).then(() => register(userId, intent));
    }
    if (registration && (registration.userId !== userId || intent === "enable")) {
      return registration.result.catch(() => undefined).then(() => register(userId, intent));
    }
    promptRequested ||= intent !== "refresh";
    if (registration) return registration.result;
    const result = registerOnce(userId, intent)
      .then(
        (value) => {
          publish(userId, value);
          return value;
        },
        (error: unknown) => {
          publish(userId, error instanceof PushDeactivationError ? "removal-failed" : "failed");
          throw error;
        },
      )
      .finally(() => {
        promptRequested = false;
        registration = null;
      });
    registration = { userId, result };
    return result;
  }

  function disable(userId: string): Promise<void> {
    if (ending) return ending;
    if (disabling) {
      if (disabling.userId === userId) return disabling.result;
      return disabling.result.catch(() => undefined).then(() => disable(userId));
    }
    const result = (async () => {
      await registration?.result.catch(() => undefined);
      if ((await dependencies.getUserId()) !== userId) throw new Error("Session changed");
      // Save intent before going online so a failed removal is retried instead of re-registering.
      await dependencies.storage.setItem(disabledKey(userId), "1");
      await removeTrackedDevices();
      publish(userId, "disabled");
    })()
      .catch((error: unknown) => {
        publish(userId, "removal-failed");
        throw error;
      })
      .finally(() => {
        disabling = null;
      });
    disabling = { userId, result };
    return result;
  }

  function endSession(signOut: () => Promise<void>, deleteAccount?: () => Promise<void>) {
    if (ending) return ending;
    ending = (async () => {
      await registration?.result.catch(() => undefined);
      await disabling?.result.catch(() => undefined);
      if (deleteAccount) {
        // Deleting the auth user cascades to all devices and revokes API access.
        const userId = await dependencies.getUserId().catch(() => undefined);
        await deleteAccount();
        const keys = [deviceStorageKey, pendingDeviceKey];
        if (userId) keys.push(disabledKey(userId));
        await Promise.all(
          keys.map((key) => dependencies.storage.removeItem(key).catch(() => undefined)),
        );
      } else {
        await removeTrackedDevices();
      }
      current = null;
      await signOut();
    })().finally(() => {
      ending = null;
    });
    return ending;
  }

  return { register, endSession, disable, status, subscribe };
}

const registrar = createPushRegistrar({
  createAndroidChannel: () =>
    Notifications.setNotificationChannelAsync("match-updates", {
      importance: Notifications.AndroidImportance.HIGH,
      name: "Match updates",
      sound: "default",
    }),
  getPermission: () => Notifications.getPermissionsAsync(),
  getUserId: async () => (await getSupabaseClient()?.auth.getSession())?.data.session?.user.id,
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

export function registerPushAfterFollow(userId: string) {
  return registrar.register(userId, "follow");
}

export function refreshPushRegistrationIfGranted(userId: string) {
  return registrar.register(userId, "refresh");
}

export const pushDevice = {
  subscribe: registrar.subscribe,
  status: registrar.status,
  enable: (userId: string) => registrar.register(userId, "enable"),
  disable: registrar.disable,
};
export const endPushSession = registrar.endSession;
