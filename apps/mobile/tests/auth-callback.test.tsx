import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Pressable, Text } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import AuthScreen from "../app/auth";

import AuthCallback from "../app/auth/callback";
import { exchangeCallback } from "@/lib/auth/oauth";

const mockStore = new Map<string, string>();
const mockSession = jest.fn(async () => ({ data: { session: { user: { id: "signup-user" } } } }));
const mockSignup = jest.fn(async () => ({
  data: { session: null, user: { id: "signup-user" } },
  error: null,
}));
jest.mock("@/lib/auth/providers", () => ({
  useAuthSettings: () => ({ external: { email: true } }),
}));
jest.mock("@/lib/auth/apple", () => ({ continueWithApple: jest.fn() }));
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
const mockExchange =
  jest.fn<
    (code: string) => Promise<{ data: { session: object; redirectType?: string }; error: null }>
  >();
const mockUpdate = jest.fn(async () => ({ error: null }));
jest.mock("expo-auth-session", () => ({ makeRedirectUri: () => "goal://auth/callback" }));
jest.mock("expo-web-browser", () => ({ maybeCompleteAuthSession: jest.fn() }));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: mockSession,
      exchangeCodeForSession: mockExchange,
      updateUser: mockUpdate,
      signUp: mockSignup,
    },
  }),
}));

function SignupMatch() {
  const { fixtureId } = useLocalSearchParams();
  return (
    <Pressable onPress={() => router.push("/auth")}>
      <Text>ACCESS MATCH {fixtureId}</Text>
    </Pressable>
  );
}
const routes = {
  "auth/callback": AuthCallback,
  account: () => <Text>MY PROFILE</Text>,
  auth: AuthScreen,
  community: () => <Text>MY COMMUNITY</Text>,
  "match/[fixtureId]": SignupMatch,
};
async function signup(initialUrl: string) {
  const screen = await renderRouter(
    {
      ...routes,
      _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
    },
    { initialUrl },
  );
  if (initialUrl.startsWith("/match")) await fireEvent.press(screen.getByText(/ACCESS MATCH/));
  await fireEvent.press(screen.getByText("ยังไม่มีบัญชี? สร้างบัญชี"));
  await fireEvent.changeText(screen.getByPlaceholderText("ชื่อที่แสดง"), "Tester");
  await fireEvent.changeText(screen.getByPlaceholderText("Email"), "member@example.com");
  await fireEvent.changeText(
    screen.getByPlaceholderText("Password (8+ characters)"),
    "password123",
  );
  await fireEvent.press(screen.getByText("CREATE ACCOUNT"));
  expect(await screen.findByText(/กรุณาเปิดลิงก์ยืนยัน/)).toBeTruthy();
  expect(mockSignup).toHaveBeenCalledWith(
    expect.objectContaining({
      options: expect.objectContaining({ emailRedirectTo: "goal://auth/callback" }),
    }),
  );
  await screen.unmount();
}
describe("mobile auth callback", () => {
  beforeEach(() => {
    mockStore.clear();
    mockExchange.mockReset();
    mockSignup.mockClear();
  });
  it("resumes email signup once after a cold start without changing the allowlisted redirect URL", async () => {
    await signup("/auth?next=community");
    mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=community-callback",
    });
    expect(await screen.findByText("MY COMMUNITY")).toBeTruthy();
    await screen.unmount();
    const again = await renderRouter(routes, { initialUrl: "/auth/callback?code=new-link" });
    expect(await again.findByText("MY PROFILE")).toBeTruthy();
  });
  it("restores the real originating match after confirming by email", async () => {
    await signup("/match/27");
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=match-callback" });
    expect(await screen.findByText("ACCESS MATCH 27")).toBeTruthy();
  });
  it("does not reuse a signup destination for another identity or an expired signup", async () => {
    await signup("/auth?next=community");
    mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
    mockSession.mockResolvedValueOnce({ data: { session: { user: { id: "unrelated-account" } } } });
    const other = await renderRouter(routes, { initialUrl: "/auth/callback?code=other-login" });
    expect(await other.findByText("MY PROFILE")).toBeTruthy();
    await other.unmount();
    await signup("/auth?next=community");
    const now = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(now + 3_600_001);
    try {
      const expired = await renderRouter(routes, {
        initialUrl: "/auth/callback?code=expired-signup",
      });
      expect(await expired.findByText("MY PROFILE")).toBeTruthy();
    } finally {
      clock.mockRestore();
    }
  });
  it("rejects untrusted next parameters on both signup and callback", async () => {
    await signup("/auth?next=https%3A%2F%2Funtrusted.example");
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=invalid-next&next=community",
    });
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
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
  it("keeps a confirmed login usable if the optional return path cannot be checked", async () => {
    mockSession.mockRejectedValueOnce(new Error("unavailable"));
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=confirmed" });
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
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
