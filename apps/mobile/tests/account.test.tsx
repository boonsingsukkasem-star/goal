import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Alert } from "react-native";

import AccountScreen from "../app/account";
import { endPushSession, PushRemovalError } from "@/lib/notifications/register";

const mockUser = { user: { id: "member", email: "member@example.com", app_metadata: {} } };
const mockSignOut = jest.fn(async () => ({ error: null }));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: mockUser, loading: false }),
}));
jest.mock("@/lib/auth/providers", () => ({ useAuthSettings: () => ({}) }));
jest.mock("@/lib/auth/oauth", () => ({ linkOAuthIdentity: jest.fn() }));
jest.mock("@/lib/auth/apple", () => ({ getAppleDeletionCode: jest.fn() }));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ auth: { signOut: mockSignOut } }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: { getMyProfile: jest.fn(async () => ({ id: "member", providers: ["email"] })) },
}));
jest.mock("@/lib/notifications/register", () => ({
  PushRemovalError: class extends Error {},
  endPushSession: jest.fn(),
}));

describe("Account sign-out", () => {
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
