import { ApiRequestError } from "@goal-app/api-client";
import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { goalApi } from "@/lib/api";
import { secureSessionStorage } from "@/lib/auth/secure-storage";
import { getSupabaseClient } from "@/lib/auth/supabase";

const deviceKeys = (userId: string) => ({
  current: `push-device-id.${userId}`,
  pending: `push-device-id-pending.${userId}`,
});
// The Expo token belongs to this installation, but each account chooses whether to use it.
const disabledKey = (userId: string) => `push-disabled.${userId}`;
const unconfirmedKey = (userId: string) => `push-unconfirmed-registration.${userId}`;

export class PushRemovalError extends Error {}
// Retiring a previous token during registration must not prompt the user to opt out.
class PushDeactivationError extends PushRemovalError {}

type PushRegistrationResult =
  | "registered"
  | "delivery-unavailable"
  | "inbox-only"
  | "denied"
  | "disabled"
  | "unsupported"
  | "signing-out"
  | "not-requested"
  | "channel-blocked";
type DevicePermission = { granted: boolean; status?: string; canAskAgain?: boolean };
type PushStatus = PushRegistrationResult | "checking" | "failed" | "removal-failed";
type RegistrationIntent = "refresh" | "resume" | "follow" | "enable";

interface PushRegistrarDependencies {
  pushEnabled: boolean;
  registrationId: () => string;
  cancelRegistration: (
    registrationId: string,
    userId: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  createAndroidChannel: () => Promise<{ importance: number } | null>;
  getPermission: () => Promise<DevicePermission>;
  getToken: () => Promise<string>;
  getUserId: () => Promise<string | undefined>;
  expoGo?: boolean;
  platform: string;
  registerDevice: (
    input: {
      registrationId: string;
      expoPushToken: string;
      platform: "ios" | "android";
      timezone: string;
    },
    userId: string,
    signal: AbortSignal,
  ) => Promise<{ device: { id: string; enabled?: boolean }; deliveryConfigured?: boolean }>;
  removeDevice: (deviceId: string, userId: string, signal: AbortSignal) => Promise<unknown>;
  requestPermission: () => Promise<DevicePermission>;
  storage: Pick<typeof secureSessionStorage, "getItem" | "setItem" | "removeItem">;
  timezone: () => string;
}

// Expo token acquisition does not take an AbortSignal. A late token must not trigger a POST.
async function bounded<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error("Push request timed out"));
      }, 20_000);
    });
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timeout);
  }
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
  let endingOwner: Promise<string | undefined> | null = null;
  let promptRequested = false;

  async function adoptLegacyIds(userId: string) {
    // Earlier builds stored one pair for the installation. Move each before clearing its old key.
    const keys = deviceKeys(userId);
    for (const [legacy, scoped] of [
      ["push-device-id", keys.current],
      ["push-device-id-pending", keys.pending],
    ] as const) {
      const id = await dependencies.storage.getItem(legacy);
      if (!id) continue;
      await dependencies.storage.setItem(scoped, id);
      await dependencies.storage.removeItem(legacy);
    }
  }

  async function disableDevice(userId: string, id: string, RemovalError = PushRemovalError) {
    try {
      if ((await dependencies.getUserId()) !== userId) throw new Error("Session changed");
      await bounded((signal) => dependencies.removeDevice(id, userId, signal));
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404 && error.code === "NOT_FOUND")
        return;
      throw new RemovalError("Could not disable push on the server", { cause: error });
    }
  }

  async function cancelUnconfirmed(userId: string, RemovalError = PushRemovalError) {
    const key = unconfirmedKey(userId);
    const registrationId = await dependencies.storage.getItem(key);
    if (!registrationId) return;
    try {
      if ((await dependencies.getUserId()) !== userId) throw new Error("Session changed");
      await bounded((signal) => dependencies.cancelRegistration(registrationId, userId, signal));
      await dependencies.storage.removeItem(key);
    } catch (error) {
      throw new RemovalError("Could not cancel push registration", { cause: error });
    }
  }

  async function removeTrackedDevices(userId: string) {
    await cancelUnconfirmed(userId, PushDeactivationError);
    for (const key of Object.values(deviceKeys(userId))) {
      const id = await dependencies.storage.getItem(key);
      if (!id) continue;
      await disableDevice(userId, id, PushDeactivationError);
      await dependencies.storage.removeItem(key);
    }
  }

  // Keep both IDs until the server has confirmed removal of the old token.
  async function finishRotation(userId: string, next: string) {
    const keys = deviceKeys(userId);
    const previous = await dependencies.storage.getItem(keys.current);
    if (previous && previous !== next) await disableDevice(userId, previous);
    await dependencies.storage.setItem(keys.current, next);
    await dependencies.storage.removeItem(keys.pending);
  }

  async function registerOnce(
    userId: string,
    intent: RegistrationIntent,
  ): Promise<PushRegistrationResult> {
    const platform = dependencies.platform;
    if (!dependencies.pushEnabled) return "inbox-only";
    if (
      (platform !== "ios" && platform !== "android") ||
      (platform === "android" && dependencies.expoGo)
    )
      return "unsupported";
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    await adoptLegacyIds(userId);
    if (await dependencies.storage.getItem(disabledKey(userId))) {
      if (intent !== "enable") {
        await removeTrackedDevices(userId);
        return "disabled";
      }
      await dependencies.storage.removeItem(disabledKey(userId));
    }
    const channel = platform === "android" ? await dependencies.createAndroidChannel() : null;
    const current = await dependencies.getPermission();
    const permission =
      current.granted || !promptRequested || current.canAskAgain === false
        ? current
        : await dependencies.requestPermission();
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    if (!permission.granted) {
      await removeTrackedDevices(userId);
      return permission.status === "undetermined" && permission.canAskAgain !== false
        ? "not-requested"
        : "denied";
    }
    // Android lets the user mute match-updates independently of the app permission.
    if (channel && channel.importance === Notifications.AndroidImportance.NONE) {
      await removeTrackedDevices(userId);
      return "channel-blocked";
    }
    const keys = deviceKeys(userId);
    await cancelUnconfirmed(userId);
    const pendingId = await dependencies.storage.getItem(keys.pending);
    if (pendingId) await finishRotation(userId, pendingId);
    const expoPushToken = await bounded(dependencies.getToken);
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    // The server might commit even when the client never receives the returned device ID.
    const registrationId = dependencies.registrationId();
    await dependencies.storage.setItem(unconfirmedKey(userId), registrationId);
    const response = await bounded((signal) =>
      dependencies.registerDevice(
        {
          registrationId,
          expoPushToken,
          platform,
          timezone: dependencies.timezone(),
        },
        userId,
        signal,
      ),
    ).catch(async (error: unknown) => {
      // The API validates DTOs before any mutation, including older builds without registrationId.
      if (error instanceof ApiRequestError && error.status === 400 && error.code === "BAD_REQUEST")
        await dependencies.storage.removeItem(unconfirmedKey(userId));
      throw error;
    });
    if (response.device.enabled === false) {
      await dependencies.storage.removeItem(unconfirmedKey(userId));
      throw new Error("Push device was not activated");
    }
    const id = response.device.id;
    const changed = (await dependencies.storage.getItem(keys.current)) !== id;
    if (changed) await dependencies.storage.setItem(keys.pending, id);
    await dependencies.storage.removeItem(unconfirmedKey(userId));
    if ((await dependencies.getUserId()) !== userId) return "signing-out";
    if (changed) await finishRotation(userId, id);
    return response.deliveryConfigured === false ? "delivery-unavailable" : "registered";
  }

  function register(userId: string, intent: RegistrationIntent): Promise<PushRegistrationResult> {
    if (ending && endingOwner) {
      const previous = ending;
      return endingOwner.then((owner) => {
        if (owner === userId) return "signing-out" as const;
        return previous.catch(() => undefined).then(() => register(userId, intent));
      });
    }
    if (disabling) {
      if (disabling.userId === userId) return disabling.result.then(() => "disabled");
      return disabling.result.catch(() => undefined).then(() => register(userId, intent));
    }
    if (registration && registration.userId === userId && intent === "resume") {
      // Coming back from the system permission prompt also emits "active". Recheck permission,
      // but don't submit a second registration if the running request saw the same decision.
      return registration.result.then(
        async (state) => {
          if (state === "channel-blocked") return register(userId, "refresh");
          if (
            state === "registered" ||
            state === "delivery-unavailable" ||
            state === "denied" ||
            state === "not-requested"
          ) {
            const permission = await dependencies.getPermission();
            const authorized = state === "registered" || state === "delivery-unavailable";
            if (permission.granted !== authorized) return register(userId, "refresh");
            if (authorized && dependencies.platform === "android") {
              const channel = await dependencies.createAndroidChannel();
              if (channel && channel.importance === Notifications.AndroidImportance.NONE)
                return register(userId, "refresh");
            }
          }
          return state;
        },
        () => register(userId, "refresh"),
      );
    }
    if (registration && (registration.userId !== userId || intent === "enable")) {
      return registration.result.catch(() => undefined).then(() => register(userId, intent));
    }
    promptRequested ||= intent === "enable" || intent === "follow";
    if (registration) return registration.result;
    const result = registerOnce(userId, intent)
      .then(
        (value) => {
          if (value !== "signing-out") publish(userId, value);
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
      await adoptLegacyIds(userId);
      await removeTrackedDevices(userId);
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
    endingOwner = dependencies.getUserId();
    ending = (async () => {
      const userId = await endingOwner;
      if (!userId) throw new Error("Session changed");
      await registration?.result.catch(() => undefined);
      await disabling?.result.catch(() => undefined);
      if ((await dependencies.getUserId()) !== userId) throw new Error("Session changed");
      await adoptLegacyIds(userId);
      if (deleteAccount) {
        // Deleting the auth user cascades to all devices and revokes API access.
        await deleteAccount();
        const keys = [
          ...Object.values(deviceKeys(userId)),
          disabledKey(userId),
          unconfirmedKey(userId),
        ];
        await Promise.all(
          keys.map((key) => dependencies.storage.removeItem(key).catch(() => undefined)),
        );
      } else {
        await removeTrackedDevices(userId);
      }
      const owner = await dependencies.getUserId();
      if (owner !== userId && (owner || !deleteAccount)) throw new Error("Session changed");
      try {
        await signOut();
        current = null;
      } catch (error) {
        publish(userId, "failed");
        throw error;
      }
    })().finally(() => {
      ending = null;
      endingOwner = null;
    });
    return ending;
  }

  return { register, endSession, disable, status, subscribe };
}

async function requestOptions(userId: string, signal: AbortSignal) {
  const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
  if (signal.aborted || !session || session.user.id !== userId) throw new Error("Session changed");
  return { signal, headers: { Authorization: `Bearer ${session.access_token}` } };
}

const registrar = createPushRegistrar({
  pushEnabled: Constants.expoConfig?.extra?.pushEnabled?.[Platform.OS] === true,
  registrationId: randomUUID,
  cancelRegistration: async (registrationId, userId, signal) =>
    goalApi.disableMyPushToken({ registrationId }, await requestOptions(userId, signal)),
  expoGo: isRunningInExpoGo(),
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
  registerDevice: async (input, userId, signal) =>
    goalApi.registerPushDevice(input, await requestOptions(userId, signal)),
  removeDevice: async (deviceId, userId, signal) =>
    goalApi.removePushDevice(deviceId, await requestOptions(userId, signal)),
  requestPermission: () => Notifications.requestPermissionsAsync(),
  storage: secureSessionStorage,
  timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Bangkok",
});

export function registerPushAfterFollow(userId: string) {
  return registrar.register(userId, "follow");
}

export function refreshPushRegistrationIfGranted(
  userId: string,
  reason: "refresh" | "resume" = "refresh",
) {
  return registrar.register(userId, reason);
}

export const pushDevice = {
  subscribe: registrar.subscribe,
  status: registrar.status,
  enable: (userId: string) => registrar.register(userId, "enable"),
  disable: registrar.disable,
};
export const endPushSession = registrar.endSession;
