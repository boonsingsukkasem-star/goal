import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Text } from "react-native";

import AuthCallback from "../app/auth/callback";
import { exchangeCallback } from "@/lib/auth/oauth";

const mockExchange =
  jest.fn<
    (code: string) => Promise<{ data: { session: object; redirectType?: string }; error: null }>
  >();
const mockUpdate = jest.fn(async () => ({ error: null }));
jest.mock("expo-auth-session", () => ({ makeRedirectUri: () => "goal://auth/callback" }));
jest.mock("expo-web-browser", () => ({ maybeCompleteAuthSession: jest.fn() }));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: { exchangeCodeForSession: mockExchange, updateUser: mockUpdate },
  }),
}));

const routes = {
  "auth/callback": AuthCallback,
  account: () => <Text>MY PROFILE</Text>,
  auth: () => <Text>LOGIN</Text>,
};
describe("mobile auth callback", () => {
  it("deduplicates concurrent deliveries but allows retry when the network request failed", async () => {
    jest.useFakeTimers();
    mockExchange
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: { session: {} }, error: null });
    const initial = exchangeCallback("retry-link");
    expect(exchangeCallback("retry-link")).toBe(initial);
    await expect(initial).rejects.toThrow("offline");
    await expect(exchangeCallback("retry-link")).resolves.toBe(false);
    expect(mockExchange).toHaveBeenCalledTimes(2);
  });
  it("rejects ambiguous confirmation links carrying an error without consuming a code", async () => {
    mockExchange.mockClear();
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=bad&error=access_denied",
    });
    expect(await screen.findByText(/ลิงก์ไม่ถูกต้อง/)).toBeTruthy();
    expect(mockExchange).not.toHaveBeenCalled();
  });
  it("decodes an encoded sign-in callback exactly once", async () => {
    mockExchange.mockClear().mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=code%2Bcallback%2F%3D",
    });
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
    expect(mockExchange).toHaveBeenCalledWith("code+callback/=");
  });
  it("keeps the user on the recovery form until a new password has been saved", async () => {
    mockExchange.mockResolvedValueOnce({
      data: { session: {}, redirectType: "recovery" },
      error: null,
    });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=recovery-link" });
    await fireEvent.changeText(
      await screen.findByPlaceholderText("รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร"),
      "new-password",
    );
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ password: "new-password" }));
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
});
