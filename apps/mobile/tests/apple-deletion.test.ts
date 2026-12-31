import { describe, expect, it, jest } from "@jest/globals";
import * as Apple from "expo-apple-authentication";
import { goalApi } from "@/lib/api";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { continueWithApple, getAppleDeletionCode } from "@/lib/auth/apple";

jest.mock("expo-apple-authentication", () => ({
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  isAvailableAsync: jest.fn(),
  signInAsync: jest.fn(),
}));
jest.mock("@/lib/auth/supabase", () => ({ getSupabaseClient: jest.fn() }));
jest.mock("expo-crypto", () => ({
  randomUUID: () => "nonce",
  CryptoDigestAlgorithm: { SHA256: "SHA256" },
  digestStringAsync: async () => "digest",
}));
jest.mock("@/lib/api", () => ({ goalApi: { updateMyProfile: jest.fn() } }));

describe("Apple deletion authorization", () => {
  it("does not call the native API on unsupported devices", async () => {
    jest.mocked(Apple.isAvailableAsync).mockResolvedValueOnce(false);
    await expect(getAppleDeletionCode()).resolves.toBeUndefined();
    expect(Apple.signInAsync).not.toHaveBeenCalled();
  });
  it("sends an available authorization code and does not bypass cancellation", async () => {
    jest.mocked(Apple.isAvailableAsync).mockResolvedValue(true);
    jest
      .mocked(Apple.signInAsync)
      .mockResolvedValueOnce({ authorizationCode: "fresh" } as Apple.AppleAuthenticationCredential);
    await expect(getAppleDeletionCode()).resolves.toBe("fresh");
    jest.mocked(Apple.signInAsync).mockRejectedValueOnce(new Error("cancelled"));
    await expect(getAppleDeletionCode()).rejects.toThrow("cancelled");
  });
});

describe("Apple profile initialization", () => {
  it("only fills an empty name for the signed-in owner and preserves success if the name was already set", async () => {
    const signInWithIdToken = jest.fn(async () => ({
      data: { user: { id: "owner" } },
      error: null,
    }));
    jest
      .mocked(getSupabaseClient)
      .mockReturnValueOnce({ auth: { signInWithIdToken } } as unknown as ReturnType<
        typeof getSupabaseClient
      >);
    jest
      .mocked(Apple.signInAsync)
      .mockResolvedValueOnce({
        identityToken: "apple-token",
        fullName: { givenName: "Fan", familyName: "Goal" },
      } as Apple.AppleAuthenticationCredential);
    jest.mocked(goalApi.updateMyProfile).mockRejectedValueOnce({ status: 409 });
    await expect(continueWithApple()).resolves.toBeUndefined();
    expect(signInWithIdToken).toHaveBeenCalledWith({
      nonce: "nonce",
      provider: "apple",
      token: "apple-token",
    });
    expect(goalApi.updateMyProfile).toHaveBeenCalledWith({
      ownerId: "owner",
      displayName: { before: null, after: "Fan Goal" },
    });
  });
});
