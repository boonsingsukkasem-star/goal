import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  deleteAccount,
  linkProvider,
  requestPasswordReset,
  requestAccountPasswordReset,
  signOut,
  updatePassword,
} from "./actions";

const auth = vi.hoisted(() => ({
  signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  getUser: vi
    .fn()
    .mockResolvedValue({ data: { user: { id: "fan", email: "member@example.com" } } }),
  getSession: vi.fn(),
  linkIdentity: vi.fn(),
  updateUser: vi.fn(),
}));
const profile = vi.hoisted(() => ({ from: vi.fn(), remove: vi.fn() }));
vi.mock("@goal-app/api-client", () => ({
  configureGoalApi: vi.fn(),
  deleteMyAccount: profile.remove,
}));
vi.mock("@/lib/supabase/providers", () => ({
  getAuthProviders: async () => ({ providers: ["google"] }),
}));
const store = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth, from: profile.from }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));

function resetForm() {
  const form = new FormData();
  form.set("resetOwner", "fan");
  form.set("password", "test-password");
  form.set("passwordConfirmation", "test-password");
  return form;
}

function accountForm(owner = "fan") {
  const form = new FormData();
  form.set("owner", owner);
  form.set("confirmation", "DELETE");
  form.set("displayName", "Fan");
  form.set("locale", "en-US");
  form.set("timezone", "Asia/Bangkok");
  form.set("provider", "google");
  return form;
}

describe("web account actions", () => {
  beforeEach(() => {
    store.get.mockReset().mockReturnValue({ value: "fan" });
    store.set.mockClear();
    auth.resetPasswordForEmail.mockReset().mockResolvedValue({ error: null });
    auth.signOut.mockReset().mockResolvedValue({ error: null });
    auth.updateUser.mockReset().mockResolvedValue({ error: null });
    auth.getSession.mockReset().mockResolvedValue({
      data: { session: { access_token: "member-token", user: { id: "fan" } } },
    });
    profile.remove.mockReset().mockResolvedValue({ deleted: true });
    profile.from.mockReset();
  });

  it("stops account actions on transient verification errors", async () => {
    auth.getUser.mockRejectedValueOnce(new Error("offline"));
    await expect(requestAccountPasswordReset(accountForm())).rejects.toThrow(
      "/account?error=auth-unavailable",
    );
    auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 429 } });
    await expect(signOut(accountForm())).rejects.toThrow("/account?error=auth-rate-limit");
    auth.getSession.mockRejectedValueOnce(new Error("offline"));
    await expect(deleteAccount(accountForm())).rejects.toThrow("/account?error=auth-unavailable");
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
    expect(profile.remove).not.toHaveBeenCalled();
  });
  it("rejects old account forms after another tab replaced the session", async () => {
    for (const action of [deleteAccount, linkProvider, signOut, requestAccountPasswordReset]) {
      await expect(action(accountForm("previous"))).rejects.toThrow(
        "/account?error=session-changed",
      );
    }
    expect(profile.remove).not.toHaveBeenCalled();
    expect(profile.from).not.toHaveBeenCalled();
    expect(auth.linkIdentity).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("deletes only after checking both the form owner and the API session", async () => {
    auth.getSession.mockResolvedValueOnce({
      data: { session: { access_token: "other-token", user: { id: "other" } } },
    });
    await expect(deleteAccount(accountForm())).rejects.toThrow("/account?error=session-changed");
    expect(profile.remove).not.toHaveBeenCalled();
    await expect(deleteAccount(accountForm())).rejects.toThrow("/?account=deleted");
    expect(profile.remove).toHaveBeenCalledExactlyOnceWith(
      { confirmation: "DELETE" },
      { headers: { authorization: "Bearer member-token" } },
    );
  });

  it("requests a password change only for the verified account email", async () => {
    const form = accountForm();
    form.set("email", "another@example.com");
    await expect(requestAccountPasswordReset(form)).rejects.toThrow("/account?reset=sent");
    expect(auth.resetPasswordForEmail).toHaveBeenCalledExactlyOnceWith("member@example.com", {
      redirectTo: expect.stringMatching(/\/auth\/callback$/),
    });
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: new Error("failed") });
    await expect(requestAccountPasswordReset(form)).rejects.toThrow("/account?error=reset-request");
  });

  it("uses the exact allowlisted callback and retains a bounded return path on success and failure", async () => {
    const form = new FormData();
    form.set("email", "member@example.com");
    form.set("next", "/match/42");
    await expect(requestPasswordReset(form)).rejects.toThrow(
      "/login?message=reset-email&next=%2Fmatch%2F42",
    );
    expect(new URL(auth.resetPasswordForEmail.mock.calls[0]![1].redirectTo).search).toBe("");
    expect(JSON.stringify(store.set.mock.calls)).not.toContain("member@example.com");
    auth.resetPasswordForEmail.mockResolvedValue({ error: new Error("failed") });
    await expect(requestPasswordReset(form)).rejects.toThrow(
      "/login?error=reset-request&next=%2Fmatch%2F42&mode=forgot",
    );
  });

  it("keeps the source on validation errors and after resetting", async () => {
    const form = resetForm();
    form.set("next", "/match/42");
    form.set("passwordConfirmation", "mismatch");
    await expect(updatePassword(form)).rejects.toThrow(
      "/login?error=password-match&next=%2Fmatch%2F42&mode=reset",
    );
    form.set("passwordConfirmation", "test-password");
    await expect(updatePassword(form)).rejects.toThrow(
      "/login?message=password-updated&next=%2Fmatch%2F42",
    );
  });

  it("can retry another password without requesting another recovery email", async () => {
    auth.updateUser.mockResolvedValueOnce({ error: { code: "same_password" } });
    await expect(updatePassword(resetForm())).rejects.toThrow(
      "/login?error=password-reused&mode=reset",
    );
    expect(store.set).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });
  it("handles a rejected email request and avoids claiming it was sent", async () => {
    auth.resetPasswordForEmail.mockRejectedValueOnce(new Error("network failure"));
    await expect(requestPasswordReset(new FormData())).rejects.toThrow(
      "/login?error=auth-unavailable&mode=forgot",
    );
    expect(store.set).not.toHaveBeenCalled();
    auth.resetPasswordForEmail.mockResolvedValueOnce({
      error: { code: "email_address_not_authorized" },
    });
    await expect(requestAccountPasswordReset(accountForm())).rejects.toThrow(
      "/account?error=email-delivery",
    );
  });

  it.each([
    ["network", "auth-unavailable"],
    ["503", "auth-unavailable"],
    ["429", "auth-rate-limit"],
  ])("retains recovery on %s while verifying the user", async (status, code) => {
    if (status === "network") auth.getUser.mockRejectedValueOnce(new Error("network"));
    else
      auth.getUser.mockResolvedValueOnce({
        data: { user: null },
        error: { status: Number(status) },
      });
    const form = resetForm();
    form.set("next", "/match/42");
    await expect(updatePassword(form)).rejects.toThrow(
      "/login?error=" + code + "&next=%2Fmatch%2F42&mode=reset",
    );
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(store.set).not.toHaveBeenCalled();
  });
  it("keeps the destination when the session expires before submitting a new password", async () => {
    auth.getUser.mockResolvedValueOnce({ data: { user: null } });
    const form = resetForm();
    form.set("next", "/news?language=en");
    await expect(updatePassword(form)).rejects.toThrow(
      "/login?error=reset-session&next=%2Fnews%3Flanguage%3Den&mode=forgot",
    );
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it("cannot change a different user's password if another tab replaced the session", async () => {
    store.get.mockReturnValue({ value: "other" });
    await expect(updatePassword(resetForm())).rejects.toThrow("/login?error=reset-session");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("rejects an old reset form after a second recovery callback changes both session and cookie", async () => {
    const form = resetForm();
    form.set("resetOwner", "first-tab-user");
    await expect(updatePassword(form)).rejects.toThrow("/login?error=reset-session");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("signs out the current browser only", async () => {
    await expect(signOut(accountForm())).rejects.toThrow(/^\/$/);
    expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
  });

  it("revokes all sessions after a successful password reset", async () => {
    await expect(updatePassword(resetForm())).rejects.toThrow("/login?message=password-updated");
    expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "global" });
  });

  it("does not sign out if the password update fails", async () => {
    auth.updateUser.mockResolvedValue({ error: new Error("failure") });
    await expect(updatePassword(resetForm())).rejects.toThrow("/login?error=password-update");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("does not report success when local logout returns an error", async () => {
    auth.signOut.mockResolvedValue({ error: new Error("private error") });
    await expect(signOut(accountForm())).rejects.toThrow("/login?error=sign-out");
  });

  it("distinguishes a successful password change from an unsuccessful global logout", async () => {
    auth.signOut.mockRejectedValue(new Error("private error"));
    await expect(updatePassword(resetForm())).rejects.toThrow("/login?error=password-sign-out");
  });
});
