import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Alert } from "react-native";

import AccountScreen from "../app/account";
import { endPushSession, PushRemovalError } from "@/lib/notifications/register";

const mockUser = { user: { id: "member", email: "member@example.com", app_metadata: {} } };
const mockGetSession = jest.fn(async () => ({
  data: { session: { ...mockUser, access_token: "member-token" } },
}));
const mockReset = jest.fn(async () => ({ error: null as Error | null }));
const mockDeleteAccount = jest.fn<(...args: unknown[]) => Promise<{ deleted: boolean }>>(
  async () => ({ deleted: true }),
);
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
jest.mock("@/lib/auth/signup-destination", () => ({ clearAuthDestinations: () => mockClear() }));
jest.mock("@/lib/auth/apple", () => ({ getAppleDeletionCode: jest.fn() }));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: { signOut: mockSignOut, getSession: mockGetSession, resetPasswordForEmail: mockReset },
  }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    getMyProfile: jest.fn(async () => ({ id: "member", providers: ["email"] })),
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
  it("sends the password-change link to the signed-in account with an exact app callback", async () => {
    const screen = await renderRouter({ index: AccountScreen });
    await fireEvent.press(await screen.findByText("เปลี่ยนรหัสผ่าน"));
    expect(await screen.findByText(/เปิดลิงก์ในอีเมล/)).toBeTruthy();
    expect(mockReset).toHaveBeenCalledWith("member@example.com", {
      redirectTo: "goal://auth/callback",
    });
    expect(mockClear).toHaveBeenCalled();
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
        await fireEvent.press(screen.getByRole("button", { name: "DELETE ACCOUNT" }));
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
    await fireEvent.press(screen.getByText("SIGN OUT"));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" }));
  });

  it("tells the user the session remains active if push removal fails", async () => {
    mockSignOut.mockClear();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    try {
      jest.mocked(endPushSession).mockRejectedValueOnce(new PushRemovalError());
      const screen = await renderRouter({ index: AccountScreen });
      await fireEvent.press(screen.getByText("SIGN OUT"));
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
