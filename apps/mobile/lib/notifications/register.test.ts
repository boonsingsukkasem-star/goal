import { ApiRequestError } from "@goal-app/api-client";
import { describe, expect, it, jest } from "@jest/globals";

import { createPushRegistrar, PushRemovalError } from "./register";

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
  const registrar = createPushRegistrar({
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
  });
  return { order, registrar, registerDevice, removeDevice, requestPermission, storage };
}

describe("mobile push registration", () => {
  it("creates the Android channel before asking for notification permission", async () => {
    const { order, registrar } = setup({ granted: false });

    await expect(registrar.register(true)).resolves.toBe("registered");

    expect(order).toEqual(["channel", "permission"]);
  });

  it("refreshes an already-granted token without prompting on app startup", async () => {
    const { registrar, registerDevice, requestPermission } = setup();

    await expect(registrar.register(false)).resolves.toBe("registered");

    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).toHaveBeenCalledWith(
      expect.objectContaining({ expoPushToken: "ExpoPushToken[current]", platform: "android" }),
    );
  });

  it("retains a registered device for logout when the server cannot send push yet", async () => {
    const { registrar, storage, removeDevice } = setup({ deliveryConfigured: false });
    await expect(registrar.register(true)).resolves.toBe("delivery-unavailable");
    expect(await storage.getItem("push-device-id")).toBe("device-current");
    await registrar.endSession(async () => undefined);
    expect(removeDevice).toHaveBeenCalledWith("device-current");
    expect(await storage.getItem("push-device-id")).toBeNull();
  });

  it("reports normal registration when delivery is configured or the server omits the flag", async () => {
    for (const deliveryConfigured of [true, undefined]) {
      const { registrar } = setup({ deliveryConfigured });
      await expect(registrar.register(true)).resolves.toBe("registered");
    }
  });

  it("does not prompt when startup refresh finds notification permission denied", async () => {
    const { registrar, registerDevice, requestPermission } = setup({ granted: false });

    await expect(registrar.register(false)).resolves.toBe("denied");

    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerDevice).not.toHaveBeenCalled();
  });

  it("replaces the stored device registration when Expo rotates the token", async () => {
    const { registrar, removeDevice, storage } = setup({ previousDeviceId: "device-previous" });

    await expect(registrar.register(false)).resolves.toBe("registered");

    expect(storage.setItem).toHaveBeenCalledWith("push-device-id", "device-current");
    expect(removeDevice).toHaveBeenCalledWith("device-previous");
  });

  it("coalesces foreground refresh and user registration into one prompt and one server call", async () => {
    const { registrar, registerDevice, requestPermission } = setup({ granted: false });
    await expect(
      Promise.all([registrar.register(false), registrar.register(true), registrar.register(false)]),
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
    const registering = registrar.register(false);
    const signingOut = registrar.endSession(async () => {
      expect(removeDevice).toHaveBeenCalledWith("device-current");
      await registrar.register(false);
    });
    await Promise.all([registering, signingOut]);
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(await storage.getItem("push-device-id")).toBeNull();
  });

  it("retries stale token removal at sign-out after rotation", async () => {
    const { registrar, removeDevice } = setup({ previousDeviceId: "device-previous" });
    removeDevice.mockRejectedValueOnce(new Error("offline"));
    await expect(registrar.register(false)).rejects.toBeInstanceOf(PushRemovalError);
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
