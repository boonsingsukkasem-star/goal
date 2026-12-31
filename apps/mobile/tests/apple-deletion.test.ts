import { describe, expect, it, jest } from "@jest/globals";
import * as Apple from "expo-apple-authentication";
import { getAppleDeletionCode } from "@/lib/auth/apple";

jest.mock("expo-apple-authentication", () => ({
  isAvailableAsync: jest.fn(),
  signInAsync: jest.fn(),
}));
jest.mock("@/lib/auth/supabase", () => ({ getSupabaseClient: jest.fn() }));
jest.mock("expo-crypto", () => ({}));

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
