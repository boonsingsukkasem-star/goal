import { ApiRequestError } from "@goal-app/api-client";
import { describe, expect, it, jest } from "@jest/globals";

import { createPushRegistrar, PushRemovalError } from "./register";

jest.mock("expo-notifications", () => ({}));

function setup(
  options: {
    deliveryConfigured?: boolean;
    granted?: boolean;
    previousDeviceId?: string | null;
  } = {},
) {
  const order: string[] = [];
  const requestPermission = jest.fn(async () => {
    order.push("permission");
    return { granted: true };
  });
  const registerDevice = jest.fn(
    async (_input: { expoPushToken: string; platform: "ios" | "android"; timezone: string }) => ({
      device: { id: "device-current" },
      ...(options.deliveryConfigured !== undefined
        ? { deliveryConfigured: options.deliveryConfigured }
        : {}),
    }),
  );
  const removeDevice = jest.fn(async (_deviceId: string) => ({ disabled: true }));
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
    createAndroidChannel: jest.fn(async () => {
      order.push("channel");
      return null;
    }),
    getPermission: jest.fn(async () => ({ granted: options.granted ?? true })),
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
  it("persists opt-out across logout and restart for only this account and ignores follows until re-enabled", async () => {
    const { dependencies, registrar, registerDevice, removeDevice, requestPermission } = setup({
      previousDeviceId: "old",
    });
    await registrar.disable("member");
    expect(removeDevice).toHaveBeenCalledWith("old");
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
    expect(await storage.getItem("push-device-id")).toBeNull();
    expect(await storage.getItem("push-device-id-pending")).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("retries a failed opt-out on foreground without re-registering, even after restart", async () => {
    const { registrar, storage, dependencies, registerDevice, removeDevice } = setup({
      previousDeviceId: "old",
    });
    removeDevice.mockRejectedValueOnce(new Error("offline"));
    await expect(registrar.disable("member")).rejects.toBeInstanceOf(PushRemovalError);
    expect(await storage.getItem("push-device-id")).toBe("old");
    await expect(createPushRegistrar(dependencies).register("member", "refresh")).resolves.toBe(
      "disabled",
    );
    expect(removeDevice).toHaveBeenCalledTimes(2);
    expect(registerDevice).not.toHaveBeenCalled();
    expect(await storage.getItem("push-device-id")).toBeNull();
  });

  it("finishes pending registration before opt-out, and blocks new requests while removing it", async () => {
    const { registrar, registerDevice, removeDevice, storage } = setup();
    const registering = registrar.register("member", "refresh");
    const disabling = registrar.disable("member");
    const foreground = registrar.register("member", "refresh");
    await Promise.all([registering, disabling, foreground]);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(removeDevice).toHaveBeenCalledWith("device-current");
    expect(await storage.getItem("push-device-id")).toBeNull();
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
    );
  });

  it("retains a registered device for logout when the server cannot send push yet", async () => {
    const { registrar, storage, removeDevice } = setup({ deliveryConfigured: false });
    await expect(registrar.register("member", "follow")).resolves.toBe("delivery-unavailable");
    expect(await storage.getItem("push-device-id")).toBe("device-current");
    await registrar.endSession(async () => undefined);
    expect(removeDevice).toHaveBeenCalledWith("device-current");
    expect(await storage.getItem("push-device-id")).toBeNull();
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

    expect(storage.setItem).toHaveBeenCalledWith("push-device-id", "device-current");
    expect(removeDevice).toHaveBeenCalledWith("device-previous");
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
    expect(await storage.getItem("push-device-id")).toBe("device-previous");
    await registrar.endSession(signOut);
    expect(removeDevice).toHaveBeenLastCalledWith("device-previous");
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id")).toBeNull();
  });

  it("waits for a pending registration before sign-out and blocks foreground re-registration", async () => {
    const { registrar, removeDevice, registerDevice, storage } = setup();
    const registering = registrar.register("member", "refresh");
    const signingOut = registrar.endSession(async () => {
      expect(removeDevice).toHaveBeenCalledWith("device-current");
      await registrar.register("member", "refresh");
    });
    await Promise.all([registering, signingOut]);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id")).toBeNull();
  });

  it("offers registration retry after rotation fails without opting the device out", async () => {
    const { registrar, removeDevice, storage } = setup({ previousDeviceId: "device-previous" });
    removeDevice
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    for (const intent of ["refresh", "enable"] as const) {
      await expect(registrar.register("member", intent)).rejects.toBeInstanceOf(PushRemovalError);
      expect(registrar.status("member")).toBe("failed");
      expect(await storage.getItem("push-device-id-pending")).toBe("device-current");
    }
    await expect(registrar.register("member", "enable")).resolves.toBe("registered");
    expect(await storage.getItem("push-device-id")).toBe("device-current");
    expect(await storage.getItem("push-device-id-pending")).toBeNull();
    expect(removeDevice).not.toHaveBeenCalledWith("device-current");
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
    expect(await storage.getItem("push-device-id")).toBeNull();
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
    expect(await storage.getItem("push-device-id")).toBeNull();
  });
});
