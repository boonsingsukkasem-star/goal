import { ApiRequestError } from "@goal-app/api-client";
import { describe, expect, it, jest } from "@jest/globals";

import { createPushRegistrar, PushRemovalError } from "./register";

jest.mock("expo-notifications", () => ({ AndroidImportance: { NONE: 2 } }));

function setup(
  options: {
    deliveryConfigured?: boolean;
    pushEnabled?: boolean;
    enabled?: boolean;
    expoGo?: boolean;
    granted?: boolean;
    previousDeviceId?: string | null;
  } = {},
) {
  const order: string[] = [];
  let sequence = 0;
  const registrationId = jest.fn(
    () => `0198b135-d9d0-7000-8000-${String(++sequence).padStart(12, "0")}`,
  );
  const requestPermission = jest.fn(async () => {
    order.push("permission");
    return { granted: true };
  });
  const registerDevice = jest.fn(
    async (
      _input: {
        registrationId: string;
        expoPushToken: string;
        platform: "ios" | "android";
        timezone: string;
      },
      _userId: string,
      _signal: AbortSignal,
    ) => ({
      device: {
        id: "device-current",
        ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
      },
      ...(options.deliveryConfigured !== undefined
        ? { deliveryConfigured: options.deliveryConfigured }
        : {}),
    }),
  );
  const removeDevice = jest.fn(
    async (_deviceId: string, _userId: string, _signal: AbortSignal) => ({ disabled: true }),
  );
  const cancelRegistration = jest.fn(
    async (_registrationId: string, _userId: string, _signal: AbortSignal) => ({ disabled: true }),
  );
  const data = new Map<string, string>();
  if (options.previousDeviceId) data.set("push-device-id", options.previousDeviceId);
  const storage = {
    getItem: jest.fn(async (key: string) => data.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      data.delete(key);
    }),
  };
  const getUserId = jest.fn(async () => "member");
  const dependencies = {
    getUserId,
    pushEnabled: options.pushEnabled ?? true,
    cancelRegistration,
    registrationId,
    expoGo: options.expoGo,
    createAndroidChannel: jest.fn(async (): Promise<{ importance: number } | null> => {
      order.push("channel");
      return null;
    }),
    getPermission: jest.fn(
      async (): Promise<{ granted: boolean; status?: string; canAskAgain?: boolean }> => ({
        granted: options.granted ?? true,
      }),
    ),
    getToken: jest.fn(async () => "ExpoPushToken[current]"),
    platform: "android",
    registerDevice,
    removeDevice,
    requestPermission,
    storage,
    timezone: () => "Asia/Bangkok",
  };
  const registrar = createPushRegistrar(dependencies);
  return {
    dependencies,
    order,
    registrar,
    registerDevice,
    removeDevice,
    requestPermission,
    storage,
  };
}

describe("mobile push registration", () => {
  it.each(["ios", "android"])(
    "uses the inbox alone on %s until push is configured",
    async (platform) => {
      const { registrar, dependencies, requestPermission, registerDevice } = setup({
        pushEnabled: false,
        granted: false,
      });
      dependencies.platform = platform;
      for (const intent of ["refresh", "follow", "resume", "enable"] as const) {
        await expect(registrar.register("member", intent)).resolves.toBe("inbox-only");
      }
      expect(dependencies.getPermission).not.toHaveBeenCalled();
      expect(dependencies.createAndroidChannel).not.toHaveBeenCalled();
      expect(requestPermission).not.toHaveBeenCalled();
      expect(dependencies.getToken).not.toHaveBeenCalled();
      expect(registerDevice).not.toHaveBeenCalled();
    },
  );

  it("distinguishes a first launch from a permission denial without prompting", async () => {
    const { dependencies, registrar, requestPermission, registerDevice } = setup();
    dependencies.getPermission.mockResolvedValue({ granted: false, status: "undetermined" });
    await expect(registrar.register("member", "refresh")).resolves.toBe("not-requested");
    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).not.toHaveBeenCalled();
    await expect(registrar.register("member", "enable")).resolves.toBe("registered");
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("does not keep asking for a permission the OS can no longer prompt for", async () => {
    const { dependencies, registrar, requestPermission, registerDevice } = setup();
    dependencies.getPermission.mockResolvedValue({ granted: false, canAskAgain: false });
    await expect(registrar.register("member", "enable")).resolves.toBe("denied");
    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).not.toHaveBeenCalled();
  });

  it("retires a blocked Android match channel and restores delivery after Settings", async () => {
    const { dependencies, registrar, requestPermission, registerDevice, removeDevice } = setup({
      previousDeviceId: "old",
    });
    dependencies.createAndroidChannel.mockResolvedValueOnce({ importance: 2 });
    await expect(registrar.register("member", "refresh")).resolves.toBe("channel-blocked");
    expect(removeDevice).toHaveBeenCalledWith("old", "member", expect.anything());
    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).not.toHaveBeenCalled();
    expect(dependencies.getToken).not.toHaveBeenCalled();
    await expect(registrar.register("member", "resume")).resolves.toBe("registered");
    expect(registerDevice).toHaveBeenCalledTimes(1);
  });

  it("does not require a cancellation after an older API rejects the registration DTO", async () => {
    const { dependencies, registrar, registerDevice, storage } = setup();
    registerDevice.mockRejectedValueOnce(
      new ApiRequestError("property registrationId should not exist", 400, "BAD_REQUEST"),
    );
    dependencies.cancelRegistration.mockRejectedValueOnce(
      new ApiRequestError("Endpoint missing", 404, "NOT_FOUND"),
    );
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBeNull();
    const signOut = jest.fn(async () => undefined);
    await registrar.endSession(signOut);
    expect(dependencies.cancelRegistration).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("preserves an ambiguous POST on an unknown error code and a missing cancellation endpoint", async () => {
    const { dependencies, registrar, registerDevice, storage } = setup();
    registerDevice.mockRejectedValueOnce(new ApiRequestError("Unknown", 400, "UNKNOWN"));
    dependencies.cancelRegistration.mockRejectedValueOnce(
      new ApiRequestError("Endpoint missing", 404, "NOT_FOUND"),
    );
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    const signOut = jest.fn(async () => undefined);
    await expect(registrar.endSession(signOut)).rejects.toBeInstanceOf(PushRemovalError);
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("does not sign out the new owner or miss their refresh during an overlapping logout", async () => {
    const { dependencies, registrar, removeDevice } = setup({ previousDeviceId: "old" });
    const signOut = jest.fn(async () => undefined);
    let next!: Promise<unknown>;
    removeDevice.mockImplementationOnce(async () => {
      dependencies.getUserId.mockResolvedValue("other");
      next = registrar.register("other", "refresh");
      return { disabled: true };
    });
    await expect(registrar.endSession(signOut)).rejects.toThrow();
    expect(signOut).not.toHaveBeenCalled();
    await expect(next).resolves.toBe("registered");
    expect(registrar.status("other")).toBe("registered");
  });
  it("does not claim delivery if the device is disabled in the registration response", async () => {
    const { registrar } = setup({ enabled: false, deliveryConfigured: true });
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    expect(registrar.status("member")).toBe("failed");
  });

  it("does not post if the cancellation reference cannot be saved", async () => {
    const { registrar, storage, registerDevice } = setup();
    storage.setItem.mockRejectedValueOnce(new Error("secure storage unavailable"));
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    expect(registerDevice).not.toHaveBeenCalled();
  });
  it("captures only the registration ID before the POST and cancels it on logout after restart", async () => {
    const { registrar, dependencies, registerDevice, storage, removeDevice } = setup();
    let tracked: string | null = null;
    registerDevice.mockImplementationOnce(async () => {
      tracked = await storage.getItem("push-unconfirmed-registration.member");
      throw new Error("reply lost");
    });
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    expect(tracked).toBe("0198b135-d9d0-7000-8000-000000000001");
    expect(registerDevice.mock.calls[0]?.[0].registrationId).toBe(tracked);
    expect(storage.setItem.mock.calls.some(([, value]) => value.includes("ExpoPushToken"))).toBe(
      false,
    );
    const restarted = createPushRegistrar(dependencies);
    const signOut = jest.fn(async () => undefined);
    dependencies.cancelRegistration.mockRejectedValueOnce(new Error("offline"));
    await expect(restarted.endSession(signOut)).rejects.toBeInstanceOf(PushRemovalError);
    expect(signOut).not.toHaveBeenCalled();
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBe(tracked);
    await restarted.endSession(signOut);
    expect(dependencies.cancelRegistration.mock.calls.map(([id, owner]) => [id, owner])).toEqual([
      [tracked, "member"],
      [tracked, "member"],
    ]);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(removeDevice).not.toHaveBeenCalled();
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBeNull();
  });

  it.each(["disable", "revoke", "delete"] as const)(
    "cleans up an unknown POST on %s under the original account only",
    async (mode) => {
      const { registrar, dependencies, storage, registerDevice } = setup();
      registerDevice.mockRejectedValueOnce(new Error("reply lost"));
      await expect(registrar.register("member", "refresh")).rejects.toThrow();
      dependencies.getUserId.mockResolvedValue("other");
      await registrar.disable("other");
      expect(dependencies.cancelRegistration).not.toHaveBeenCalled();
      dependencies.getUserId.mockResolvedValue("member");
      if (mode === "disable") await registrar.disable("member");
      if (mode === "revoke") {
        dependencies.getPermission.mockResolvedValue({ granted: false });
        await expect(registrar.register("member", "resume")).resolves.toBe("denied");
      }
      if (mode === "delete") {
        await registrar.endSession(
          async () => undefined,
          async () => undefined,
        );
        expect(dependencies.cancelRegistration).not.toHaveBeenCalled();
      } else {
        expect(dependencies.cancelRegistration).toHaveBeenCalledWith(
          "0198b135-d9d0-7000-8000-000000000001",
          "member",
          expect.anything(),
        );
      }
      expect(await storage.getItem("push-unconfirmed-registration.member")).toBeNull();
    },
  );

  it("cancels an unconfirmed POST before rotation, then retains only the confirmed ID", async () => {
    const { registrar, dependencies, storage, registerDevice } = setup();
    registerDevice.mockRejectedValueOnce(new Error("reply lost"));
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    dependencies.getToken.mockResolvedValue("ExpoPushToken[rotated]");
    dependencies.cancelRegistration.mockRejectedValueOnce(new Error("offline"));
    await expect(registrar.register("member", "refresh")).rejects.toBeInstanceOf(PushRemovalError);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBe(
      "0198b135-d9d0-7000-8000-000000000001",
    );
    await expect(registrar.register("member", "refresh")).resolves.toBe("registered");
    expect(dependencies.cancelRegistration).toHaveBeenLastCalledWith(
      "0198b135-d9d0-7000-8000-000000000001",
      "member",
      expect.anything(),
    );
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBeNull();
    expect(await storage.getItem("push-device-id.member")).toBe("device-current");
  });

  it("cancels the previous request before retrying the same token after a failed ID write", async () => {
    const { registrar, dependencies, registerDevice, storage } = setup();
    registerDevice.mockImplementationOnce(async () => {
      storage.setItem.mockRejectedValueOnce(new Error("busy"));
      return { device: { id: "device-current" } };
    });
    await expect(registrar.register("member", "refresh")).rejects.toThrow();
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBe(
      "0198b135-d9d0-7000-8000-000000000001",
    );
    await expect(registrar.register("member", "refresh")).resolves.toBe("registered");
    expect(dependencies.cancelRegistration).toHaveBeenCalledWith(
      "0198b135-d9d0-7000-8000-000000000001",
      "member",
      expect.anything(),
    );
    expect(registerDevice.mock.calls[1]?.[0].registrationId).toBe(
      "0198b135-d9d0-7000-8000-000000000002",
    );
    expect(await storage.getItem("push-unconfirmed-registration.member")).toBeNull();
  });
  it("does not create a channel, prompt or fetch a token on unsupported runtimes", async () => {
    for (const platform of ["android", "web"]) {
      const { dependencies, requestPermission, registrar } = setup({
        granted: false,
        expoGo: platform === "android",
      });
      dependencies.platform = platform;
      await expect(registrar.register("member", "follow")).resolves.toBe("unsupported");
      expect(dependencies.createAndroidChannel).not.toHaveBeenCalled();
      expect(requestPermission).not.toHaveBeenCalled();
      expect(dependencies.getToken).not.toHaveBeenCalled();
    }
  });

  it("keeps native iOS registration without creating Android channels", async () => {
    const { dependencies, registrar } = setup();
    dependencies.platform = "ios";
    await expect(registrar.register("member", "refresh")).resolves.toBe("registered");
    expect(dependencies.createAndroidChannel).not.toHaveBeenCalled();
    expect(dependencies.registerDevice.mock.calls[0]?.[0].platform).toBe("ios");
  });

  it("does not use another account's tracked IDs on a revoked or opted-out device", async () => {
    const { dependencies, registrar, removeDevice } = setup();
    await registrar.register("member", "refresh");
    dependencies.getUserId.mockResolvedValue("other");
    dependencies.getPermission.mockResolvedValue({ granted: false });
    const restarted = createPushRegistrar(dependencies);
    await expect(restarted.register("other", "refresh")).resolves.toBe("denied");
    await restarted.disable("other");
    await restarted.endSession(async () => undefined);
    expect(removeDevice).not.toHaveBeenCalled();
    dependencies.getUserId.mockResolvedValue("member");
    await expect(restarted.register("member", "refresh")).resolves.toBe("denied");
    expect(removeDevice.mock.calls.map(([id]) => id)).toEqual(["device-current"]);
  });

  it("never rotates the previous owner's token under the new session", async () => {
    const { dependencies, registrar, registerDevice, removeDevice } = setup();
    await registrar.register("member", "refresh");
    registerDevice.mockImplementationOnce(async () => {
      dependencies.getUserId.mockResolvedValue("other");
      return { device: { id: "replacement" } };
    });
    await expect(registrar.register("member", "refresh")).resolves.toBe("signing-out");
    await registrar.disable("other");
    expect(removeDevice).not.toHaveBeenCalled();
    dependencies.getUserId.mockResolvedValue("member");
    await registrar.disable("member");
    expect(removeDevice.mock.calls.map(([id]) => id)).toEqual(["device-current", "replacement"]);
  });

  it("bounds token acquisition before logout and ignores late tokens", async () => {
    jest.useFakeTimers();
    try {
      const { dependencies, registrar, registerDevice } = setup();
      let finish!: (token: string) => void;
      dependencies.getToken.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const registration = registrar.register("member", "refresh").catch(() => undefined);
      const signOut = jest.fn(async () => undefined);
      const closing = registrar.endSession(signOut);
      await jest.advanceTimersByTimeAsync(30_001);
      expect(signOut).toHaveBeenCalledTimes(1);
      finish("late");
      await Promise.all([registration, closing]);
      expect(registerDevice).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("keeps a failed logout retryable when the device removal request never returns", async () => {
    jest.useFakeTimers();
    try {
      const { registrar, removeDevice } = setup({ previousDeviceId: "old" });
      removeDevice.mockReturnValueOnce(new Promise(() => undefined));
      const signOut = jest.fn(async () => undefined);
      const failed = jest.fn();
      const result = registrar.endSession(signOut).catch(failed);
      await jest.advanceTimersByTimeAsync(30_001);
      expect(removeDevice.mock.calls[0]?.[2]?.aborted).toBe(true);
      expect(failed).toHaveBeenCalledWith(expect.any(PushRemovalError));
      expect(signOut).not.toHaveBeenCalled();
      await result;
      await registrar.endSession(signOut);
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(removeDevice.mock.calls.map(([id]) => id)).toEqual(["old", "old"]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("aborts a hung registration and permits an explicit retry without overlapping it", async () => {
    jest.useFakeTimers();
    try {
      const { registrar, registerDevice } = setup();
      registerDevice.mockReturnValueOnce(new Promise(() => undefined));
      const first = registrar.register("member", "refresh").catch(() => undefined);
      await jest.advanceTimersByTimeAsync(30_001);
      expect(registerDevice.mock.calls[0]?.[2]?.aborted).toBe(true);
      expect(registrar.status("member")).toBe("failed");
      await first;
      await expect(registrar.register("member", "enable")).resolves.toBe("registered");
      expect(registerDevice).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not let late registration of a stale session replace the owner's device status", async () => {
    const { registrar, dependencies } = setup();
    await registrar.register("member", "refresh");
    dependencies.getUserId.mockResolvedValue("member");
    await expect(registrar.register("other", "refresh")).resolves.toBe("signing-out");
    expect(registrar.status("member")).toBe("registered");
  });

  it("offers retry if logout failed after device deactivation", async () => {
    const { registrar } = setup();
    await registrar.register("member", "refresh");
    await expect(
      registrar.endSession(async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow();
    expect(registrar.status("member")).toBe("failed");
    await expect(registrar.register("member", "enable")).resolves.toBe("registered");
  });

  it("honors a Settings revocation while a refresh is already in progress", async () => {
    const { dependencies, registrar, removeDevice } = setup();
    let returning!: Promise<unknown>;
    dependencies.getToken.mockImplementationOnce(async () => {
      dependencies.getPermission.mockResolvedValue({ granted: false });
      returning = registrar.register("member", "resume");
      return "ExpoPushToken[current]";
    });
    await registrar.register("member", "refresh");
    await expect(returning).resolves.toBe("denied");
    expect(dependencies.requestPermission).not.toHaveBeenCalled();
    expect(removeDevice.mock.calls.map(([id]) => id)).toEqual(["device-current"]);
    expect(registrar.status("member")).toBe("denied");
  });

  it("does not submit twice when accepting the system prompt resumes the app", async () => {
    const { dependencies, registrar, registerDevice, requestPermission } = setup({
      granted: false,
    });
    let resumed!: Promise<unknown>;
    requestPermission.mockImplementationOnce(async () => {
      dependencies.getPermission.mockResolvedValue({ granted: true });
      resumed = registrar.register("member", "resume");
      return { granted: true };
    });
    await expect(registrar.register("member", "follow")).resolves.toBe("registered");
    await expect(resumed).resolves.toBe("registered");
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(registerDevice).toHaveBeenCalledTimes(1);
  });
  it("persists opt-out across logout and restart for only this account and ignores follows until re-enabled", async () => {
    const { dependencies, registrar, registerDevice, removeDevice, requestPermission } = setup({
      previousDeviceId: "old",
    });
    await registrar.disable("member");
    expect(removeDevice).toHaveBeenCalledWith("old", "member", expect.anything());
    await registrar.endSession(async () => undefined);
    const restarted = createPushRegistrar(dependencies);
    await expect(restarted.register("member", "refresh")).resolves.toBe("disabled");
    await expect(restarted.register("member", "follow")).resolves.toBe("disabled");
    expect(registerDevice).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
    dependencies.getUserId.mockResolvedValue("other");
    await expect(restarted.register("other", "refresh")).resolves.toBe("registered");
    await restarted.endSession(async () => undefined);
    dependencies.getUserId.mockResolvedValue("member");
    await expect(restarted.register("member", "refresh")).resolves.toBe("disabled");
    await expect(restarted.register("member", "enable")).resolves.toBe("registered");
    await expect(restarted.register("member", "refresh")).resolves.toBe("registered");
  });

  it("removes current and pending registrations when permission is revoked without prompting", async () => {
    const { registrar, storage, removeDevice, requestPermission } = setup({
      granted: false,
      previousDeviceId: "old",
    });
    await storage.setItem("push-device-id-pending", "new");
    await expect(registrar.register("member", "refresh")).resolves.toBe("denied");
    expect(removeDevice.mock.calls.map(([id]) => id)).toEqual(["old", "new"]);
    expect(await storage.getItem("push-device-id.member")).toBeNull();
    expect(await storage.getItem("push-device-id-pending.member")).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("retries a failed opt-out on foreground without re-registering, even after restart", async () => {
    const { registrar, storage, dependencies, registerDevice, removeDevice } = setup({
      previousDeviceId: "old",
    });
    removeDevice.mockRejectedValueOnce(new Error("offline"));
    await expect(registrar.disable("member")).rejects.toBeInstanceOf(PushRemovalError);
    expect(await storage.getItem("push-device-id.member")).toBe("old");
    await expect(createPushRegistrar(dependencies).register("member", "refresh")).resolves.toBe(
      "disabled",
    );
    expect(removeDevice).toHaveBeenCalledTimes(2);
    expect(registerDevice).not.toHaveBeenCalled();
    expect(await storage.getItem("push-device-id.member")).toBeNull();
  });

  it("finishes pending registration before opt-out, and blocks new requests while removing it", async () => {
    const { registrar, registerDevice, removeDevice, storage } = setup();
    const registering = registrar.register("member", "refresh");
    const disabling = registrar.disable("member");
    const foreground = registrar.register("member", "refresh");
    await Promise.all([registering, disabling, foreground]);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(removeDevice).toHaveBeenCalledWith("device-current", "member", expect.anything());
    expect(await storage.getItem("push-device-id.member")).toBeNull();
    expect(registrar.status("member")).toBe("disabled");
  });

  it("does not register against a new session after an old user opened a permission prompt", async () => {
    const { registrar, dependencies, registerDevice } = setup({ granted: false });
    dependencies.requestPermission.mockImplementationOnce(async () => {
      dependencies.getUserId.mockResolvedValue("other");
      return { granted: true };
    });
    await registrar.register("member", "follow");
    expect(registerDevice).not.toHaveBeenCalled();
  });

  it("refreshes a new account after an overlapping device opt-out finishes", async () => {
    const { registrar, dependencies, removeDevice } = setup({ previousDeviceId: "old" });
    let next!: Promise<string>;
    removeDevice.mockImplementationOnce(async () => {
      dependencies.getUserId.mockResolvedValue("other");
      next = registrar.register("other", "refresh");
      return { disabled: true };
    });
    await registrar.disable("member");
    await expect(next).resolves.toBe("registered");
    expect(registrar.status("other")).toBe("registered");
  });

  it("clears the local opt-out only for a deleted account", async () => {
    const { registrar, dependencies } = setup();
    await registrar.disable("member");
    dependencies.getUserId.mockResolvedValue("other");
    await registrar.disable("other");
    await registrar.endSession(
      async () => undefined,
      async () => undefined,
    );
    await expect(registrar.register("other", "refresh")).resolves.toBe("registered");
    await registrar.endSession(async () => undefined);
    dependencies.getUserId.mockResolvedValue("member");
    await expect(registrar.register("member", "refresh")).resolves.toBe("disabled");
  });

  it("creates the Android channel before asking for notification permission", async () => {
    const { order, registrar } = setup({ granted: false });

    await expect(registrar.register("member", "follow")).resolves.toBe("registered");

    expect(order).toEqual(["channel", "permission"]);
  });

  it("refreshes an already-granted token without prompting on app startup", async () => {
    const { registrar, registerDevice, requestPermission } = setup();

    await expect(registrar.register("member", "refresh")).resolves.toBe("registered");

    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).toHaveBeenCalledWith(
      expect.objectContaining({ expoPushToken: "ExpoPushToken[current]", platform: "android" }),
      "member",
      expect.anything(),
    );
  });

  it("retains a registered device for logout when the server cannot send push yet", async () => {
    const { registrar, storage, removeDevice } = setup({ deliveryConfigured: false });
    await expect(registrar.register("member", "follow")).resolves.toBe("delivery-unavailable");
    expect(await storage.getItem("push-device-id.member")).toBe("device-current");
    await registrar.endSession(async () => undefined);
    expect(removeDevice).toHaveBeenCalledWith("device-current", "member", expect.anything());
    expect(await storage.getItem("push-device-id.member")).toBeNull();
  });

  it("reports normal registration when delivery is configured or the server omits the flag", async () => {
    for (const deliveryConfigured of [true, undefined]) {
      const { registrar } = setup({ deliveryConfigured });
      await expect(registrar.register("member", "follow")).resolves.toBe("registered");
    }
  });

  it("does not prompt when startup refresh finds notification permission denied", async () => {
    const { registrar, registerDevice, requestPermission } = setup({ granted: false });

    await expect(registrar.register("member", "refresh")).resolves.toBe("denied");

    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).not.toHaveBeenCalled();
  });

  it("replaces the stored device registration when Expo rotates the token", async () => {
    const { registrar, removeDevice, storage } = setup({ previousDeviceId: "device-previous" });

    await expect(registrar.register("member", "refresh")).resolves.toBe("registered");

    expect(storage.setItem).toHaveBeenCalledWith("push-device-id.member", "device-current");
    expect(removeDevice).toHaveBeenCalledWith("device-previous", "member", expect.anything());
  });

  it("coalesces foreground refresh and user registration into one prompt and one server call", async () => {
    const { registrar, registerDevice, requestPermission } = setup({ granted: false });
    await expect(
      Promise.all([
        registrar.register("member", "refresh"),
        registrar.register("member", "follow"),
        registrar.register("member", "refresh"),
      ]),
    ).resolves.toEqual(["registered", "registered", "registered"]);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("keeps the device ID and session until remote removal succeeds", async () => {
    const { registrar, storage, removeDevice } = setup({ previousDeviceId: "device-previous" });
    removeDevice.mockRejectedValueOnce(new Error("offline"));
    const signOut = jest.fn(async () => undefined);
    await expect(registrar.endSession(signOut)).rejects.toBeInstanceOf(PushRemovalError);
    expect(signOut).not.toHaveBeenCalled();
    expect(await storage.getItem("push-device-id.member")).toBe("device-previous");
    await registrar.endSession(signOut);
    expect(removeDevice).toHaveBeenLastCalledWith("device-previous", "member", expect.anything());
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id.member")).toBeNull();
  });

  it("waits for a pending registration before sign-out and blocks foreground re-registration", async () => {
    const { registrar, removeDevice, registerDevice, storage } = setup();
    const registering = registrar.register("member", "refresh");
    const signingOut = registrar.endSession(async () => {
      expect(removeDevice).toHaveBeenCalledWith("device-current", "member", expect.anything());
      await registrar.register("member", "refresh");
    });
    await Promise.all([registering, signingOut]);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id.member")).toBeNull();
  });

  it("offers registration retry after rotation fails without opting the device out", async () => {
    const { registrar, removeDevice, storage } = setup({ previousDeviceId: "device-previous" });
    removeDevice
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    for (const intent of ["refresh", "enable"] as const) {
      await expect(registrar.register("member", intent)).rejects.toBeInstanceOf(PushRemovalError);
      expect(registrar.status("member")).toBe("failed");
      expect(await storage.getItem("push-device-id-pending.member")).toBe("device-current");
    }
    await expect(registrar.register("member", "enable")).resolves.toBe("registered");
    expect(await storage.getItem("push-device-id.member")).toBe("device-current");
    expect(await storage.getItem("push-device-id-pending.member")).toBeNull();
    expect(removeDevice.mock.calls.map(([id]) => id)).not.toContain("device-current");
  });

  it("retains removal retry when system permission was revoked", async () => {
    const { registrar, removeDevice } = setup({
      granted: false,
      previousDeviceId: "device-previous",
    });
    removeDevice.mockRejectedValueOnce(new Error("offline"));
    await expect(registrar.register("member", "refresh")).rejects.toBeInstanceOf(PushRemovalError);
    expect(registrar.status("member")).toBe("removal-failed");
  });

  it("retries stale token removal at sign-out after rotation", async () => {
    const { registrar, removeDevice } = setup({ previousDeviceId: "device-previous" });
    removeDevice.mockRejectedValueOnce(new Error("offline"));
    await expect(registrar.register("member", "refresh")).rejects.toBeInstanceOf(PushRemovalError);
    await registrar.endSession(async () => undefined);
    expect(removeDevice.mock.calls.map(([device]) => device)).toEqual([
      "device-previous",
      "device-previous",
      "device-current",
    ]);
  });

  it("clears the local device after confirmed deletion without a request using the revoked session", async () => {
    const { registrar, removeDevice, storage } = setup({ previousDeviceId: "device-previous" });
    const deleteAccount = jest.fn(async () => undefined);
    const signOut = jest.fn(async () => undefined);
    await registrar.endSession(signOut, deleteAccount);
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(removeDevice).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id.member")).toBeNull();
  });

  it("treats a confirmed missing device as already removed and deduplicates sign-out", async () => {
    const { registrar, removeDevice, storage } = setup({ previousDeviceId: "device-previous" });
    removeDevice.mockRejectedValueOnce(
      new ApiRequestError("Push device not found", 404, "NOT_FOUND"),
    );
    const signOut = jest.fn(async () => undefined);
    await Promise.all([registrar.endSession(signOut), registrar.endSession(signOut)]);
    expect(removeDevice).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id.member")).toBeNull();
  });
});
