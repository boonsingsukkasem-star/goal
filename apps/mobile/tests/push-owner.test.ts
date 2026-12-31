import { describe, expect, it, jest } from "@jest/globals";
import { goalApi } from "@/lib/api";
import { endPushSession, refreshPushRegistrationIfGranted } from "@/lib/notifications/register";

const mockStore = new Map<string, string>();
const mockSession = jest.fn(async () => ({
  data: { session: { user: { id: "A" }, access_token: "test-account-A" } },
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession: () => mockSession() } }),
}));
jest.mock("@/lib/auth/secure-storage", () => ({
  secureSessionStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStore.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStore.delete(key);
    },
  },
}));
jest.mock("expo-constants", () => ({
  easConfig: { projectId: "test" },
  expoConfig: { extra: { pushEnabled: { ios: true, android: true } } },
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "925ef6ea-7631-4f2f-89a9-690215be550d" }));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: async () => ({ granted: true }),
  getExpoPushTokenAsync: async () => ({ data: "ExpoPushToken[test]" }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    registerPushDevice: jest.fn(),
    disableMyPushToken: jest.fn(async () => ({ disabled: true })),
    removePushDevice: jest.fn(async () => ({ disabled: true })),
  },
}));

describe("authenticated native push requests", () => {
  it("pins the account authorization on registration, cancellation and removal", async () => {
    const post = jest.mocked(goalApi.registerPushDevice);
    const options = expect.objectContaining({
      signal: expect.anything(),
      headers: { Authorization: "Bearer test-account-A" },
    });
    post.mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce({
      device: {
        id: "device-A",
        enabled: true,
        platform: "ios",
        lastSeenAt: "2026-12-31T12:00:00Z",
      },
    });
    await expect(refreshPushRegistrationIfGranted("A")).rejects.toThrow("lost response");
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        registrationId: "925ef6ea-7631-4f2f-89a9-690215be550d",
      }),
      options,
    );
    await expect(refreshPushRegistrationIfGranted("A")).resolves.toBe("registered");
    expect(goalApi.disableMyPushToken).toHaveBeenCalledWith(
      {
        registrationId: "925ef6ea-7631-4f2f-89a9-690215be550d",
      },
      options,
    );
    await endPushSession(async () => undefined);
    expect(goalApi.removePushDevice).toHaveBeenCalledWith("device-A", options);
    expect(mockStore.size).toBe(0);
  });
});
