import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Alert, Text } from "react-native";

import AccountScreen from "../app/account";
import { endPushSession, PushRemovalError } from "@/lib/notifications/register";

const mockProfile = {
  id: "member",
  providers: ["email"],
  displayName: "Original",
  locale: "th-TH",
  timezone: "Asia/Bangkok",
  avatarUrl: null,
};
const mockLoad = jest.fn<(options?: RequestInit) => Promise<typeof mockProfile>>(
  async () => mockProfile,
);
const mockUpdate = jest.fn(async () => ({
  ...mockProfile,
  displayName: "Saved name",
  locale: "en-US",
  avatarUrl: "https://example.org/saved.jpg",
}));
const mockUser = { user: { id: "member", email: "member@example.com", app_metadata: {} } };
const mockGetSession = jest.fn(async () => ({
  data: { session: { ...mockUser, access_token: "member-token" } },
}));
const mockReset = jest.fn(async () => ({ error: null as Error | null }));
const mockDeleteAccount = jest.fn<(...args: unknown[]) => Promise<{ deleted: boolean }>>(
  async () => ({ deleted: true }),
);
const mockRemember = jest.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mockClear = jest.fn(async () => undefined);
const mockSignOut = jest.fn(async () => ({ error: null }));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: mockUser, loading: false }),
}));
jest.mock("@/lib/auth/providers", () => ({ useAuthSettings: () => ({}) }));
jest.mock("@/lib/auth/oauth", () => ({
  linkOAuthIdentity: jest.fn(),
  redirectTo: "goal://auth/callback",
}));
jest.mock("@/lib/auth/signup-destination", () => ({
  clearAuthDestinations: () => mockClear(),
  rememberRecoveryDestination: (...args: unknown[]) => mockRemember(...args),
}));
jest.mock("@/lib/auth/apple", () => ({ getAppleDeletionCode: jest.fn() }));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: { signOut: mockSignOut, getSession: mockGetSession, resetPasswordForEmail: mockReset },
  }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    getMyProfile: (options?: RequestInit) => mockLoad(options),
    updateMyProfile: (...args: []) => mockUpdate(...args),
    deleteMyAccount: (...args: unknown[]) => mockDeleteAccount(...args),
  },
}));
jest.mock("@/lib/notifications/register", () => ({
  PushRemovalError: class extends Error {},
  endPushSession: jest.fn(),
}));

describe("Account actions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(endPushSession).mockReset();
    mockGetSession.mockResolvedValue({
      data: { session: { ...mockUser, access_token: "member-token" } },
    });
  });
  it("does not load a different account during a session transition", async () => {
    mockGetSession.mockResolvedValueOnce({
      data: { session: { user: { ...mockUser.user, id: "other" }, access_token: "other-token" } },
    });
    const screen = await renderRouter({ account: AccountScreen }, { initialUrl: "/account" });
    expect(mockLoad).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("โหลดโปรไฟล์ไม่ได้ · ลองใหม่"));
    expect(mockLoad.mock.lastCall?.[0]).toMatchObject({
      headers: { authorization: "Bearer member-token" },
      signal: expect.anything(),
    });
  });
  it("lets the owner retry a stalled profile without waiting for a late response", async () => {
    mockLoad.mockImplementationOnce(() => new Promise(() => {}));
    const screen = await renderRouter(
      { account: AccountScreen },
      { initialUrl: "/account?language=en" },
    );
    await act(async () => jest.advanceTimersByTimeAsync(20_001));
    expect(mockLoad.mock.calls[0]?.[0]?.signal?.aborted).toBe(true);
    await fireEvent.press(screen.getByText("Could not load your profile · Retry"));
    expect(await screen.findByText("Edit profile")).toBeTruthy();
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });
  it("cancels a stalled profile on blur and reloads it on return", async () => {
    mockLoad.mockImplementationOnce(() => new Promise(() => {}));
    const screen = await renderRouter(
      {
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
        account: AccountScreen,
        explore: () => <Text>Explore</Text>,
      },
      { initialUrl: "/account" },
    );
    const signal = mockLoad.mock.calls[0]?.[0]?.signal;
    expect(signal?.aborted).toBe(false);
    await act(async () => router.push("/explore"));
    expect(signal?.aborted).toBe(true);
    await act(async () => router.back());
    expect(await screen.findByText("แก้ไขโปรไฟล์")).toBeTruthy();
    expect(screen.queryByText("โหลดโปรไฟล์ไม่ได้ · ลองใหม่")).toBeNull();
  });
  it("offers a retry without displaying a profile belonging to another account", async () => {
    mockLoad.mockResolvedValueOnce({ ...mockProfile, id: "other", displayName: "Private name" });
    const screen = await renderRouter({ account: AccountScreen }, { initialUrl: "/account" });
    expect(screen.queryByText("Private name")).toBeNull();
    await fireEvent.press(screen.getByText("โหลดโปรไฟล์ไม่ได้ · ลองใหม่"));
    expect(await screen.findByText("แก้ไขโปรไฟล์")).toBeTruthy();
  });
  it("keeps a saved profile and the new language when a pre-save refresh arrives late", async () => {
    const screen = await renderRouter(
      {
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
        account: AccountScreen,
        explore: () => <Text>Explore</Text>,
      },
      { initialUrl: "/account" },
    );
    await fireEvent.press(await screen.findByText("แก้ไขโปรไฟล์"));
    await fireEvent.changeText(screen.getByLabelText("ชื่อที่แสดง"), "Saved name");
    await fireEvent.press(screen.getByText("English"));
    let finish!: () => void;
    mockLoad.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(mockProfile);
        }),
    );
    await act(async () => router.push("/explore"));
    await act(async () => router.back());
    await fireEvent.press(await screen.findByText("บันทึกโปรไฟล์"));
    expect(await screen.findByText("Profile saved")).toBeTruthy();
    expect(mockUpdate).toHaveBeenCalledWith(
      {
        ownerId: "member",
        displayName: { before: "Original", after: "Saved name" },
        locale: { before: "th-TH", after: "en-US" },
      },
      { headers: { authorization: "Bearer member-token" } },
    );
    expect(screen.getByLabelText("Profile photo").props.source.uri).toBe(
      "https://example.org/saved.jpg",
    );
    await fireEvent(screen.getByLabelText("Profile photo"), "error", {
      nativeEvent: { error: "unavailable" },
    });
    expect(screen.queryByLabelText("Profile photo")).toBeNull();
    await act(async () => finish());
    expect(screen.getByText("Saved name")).toBeTruthy();
    expect(screen.getByText("Edit profile")).toBeTruthy();
  });
  it("retains English for password recovery and the Community link", async () => {
    const screen = await renderRouter(
      {
        account: AccountScreen,
        community: function Community() {
          const { language } = useLocalSearchParams();
          return <Text>Community {language}</Text>;
        },
      },
      { initialUrl: "/account?language=en" },
    );
    await fireEvent.press(await screen.findByText("Change password"));
    expect(await screen.findByText(/Open the email link/)).toBeTruthy();
    expect(mockRemember).toHaveBeenCalledWith("member@example.com", {
      pathname: "/account",
      params: { language: "en" },
    });
    await fireEvent.press(screen.getByText("Favorites and notifications →"));
    expect(await screen.findByText("Community en")).toBeTruthy();
  });
  it("sends the password-change link to the signed-in account with an exact app callback", async () => {
    const screen = await renderRouter({ index: AccountScreen });
    await fireEvent.press(await screen.findByText("เปลี่ยนรหัสผ่าน"));
    expect(await screen.findByText(/เปิดลิงก์ในอีเมล/)).toBeTruthy();
    expect(mockReset).toHaveBeenCalledWith("member@example.com", {
      redirectTo: "goal://auth/callback",
    });
    expect(mockClear).toHaveBeenCalled();
    expect(mockRemember).toHaveBeenCalledWith("member@example.com", "/account");
    mockReset.mockResolvedValueOnce({ error: new Error("offline") });
    await fireEvent.press(screen.getByText("เปลี่ยนรหัสผ่าน"));
    expect(await screen.findByText(/ส่งลิงก์เปลี่ยนรหัสผ่านไม่ได้/)).toBeTruthy();
    expect(screen.queryByText(/เปิดลิงก์ในอีเมล/)).toBeNull();
  });

  it.each([false, true])(
    "deletes only the account shown at confirmation (switch=%s)",
    async (switched) => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
      try {
        jest.mocked(endPushSession).mockImplementationOnce(async (signOut, remove) => {
          await remove?.();
          await signOut();
        });
        const screen = await renderRouter(
          { index: () => null, account: AccountScreen },
          { initialUrl: "/account" },
        );
        await fireEvent.press(screen.getByRole("button", { name: "ลบบัญชี" }));
        if (switched)
          mockGetSession.mockResolvedValue({
            data: {
              session: { access_token: "other-token", user: { ...mockUser.user, id: "other" } },
            },
          });
        await act(async () => alert.mock.calls[0]![2]![1]!.onPress?.());
        if (switched) {
          await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
          expect(mockDeleteAccount).not.toHaveBeenCalled();
          expect(mockSignOut).not.toHaveBeenCalled();
        } else {
          await waitFor(() =>
            expect(mockDeleteAccount).toHaveBeenCalledWith(
              { confirmation: "DELETE", appleAuthorizationCode: undefined },
              { headers: { authorization: "Bearer member-token" } },
            ),
          );
          expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
        }
      } finally {
        alert.mockRestore();
      }
    },
  );
  it("signs out only the device whose push registration was removed", async () => {
    jest.mocked(endPushSession).mockImplementationOnce(async (signOut) => signOut());
    const screen = await renderRouter(
      { index: () => null, account: AccountScreen },
      { initialUrl: "/account" },
    );
    await fireEvent.press(screen.getByRole("button", { name: "ออกจากระบบ" }));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" }));
  });

  it("tells the user the session remains active if push removal fails", async () => {
    mockSignOut.mockClear();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    try {
      jest.mocked(endPushSession).mockRejectedValueOnce(new PushRemovalError());
      const screen = await renderRouter({ index: AccountScreen });
      await fireEvent.press(screen.getByRole("button", { name: "ออกจากระบบ" }));
      await waitFor(() =>
        expect(alert).toHaveBeenCalledWith(
          "ยังไม่ได้ออกจากระบบ",
          expect.stringMatching(/ลองออกจากระบบ/),
        ),
      );
      expect(mockSignOut).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });
});
