import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestPasswordReset, signOut, updatePassword } from "./actions";

const auth = vi.hoisted(() => ({
  signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  getUser: vi.fn().mockResolvedValue({ data: { user: { id: "fan" } } }),
  updateUser: vi.fn(),
}));
const store = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ auth }) }));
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

describe("web session logout", () => {
  beforeEach(() => {
    store.get.mockReset().mockReturnValue({ value: "fan" });
    store.set.mockClear();
    auth.resetPasswordForEmail.mockReset().mockResolvedValue({ error: null });
    auth.signOut.mockReset().mockResolvedValue({ error: null });
    auth.updateUser.mockReset().mockResolvedValue({ error: null });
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
    await expect(signOut()).rejects.toThrow(/^\/$/);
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
    await expect(signOut()).rejects.toThrow("/login?error=sign-out");
  });

  it("distinguishes a successful password change from an unsuccessful global logout", async () => {
    auth.signOut.mockRejectedValue(new Error("private error"));
    await expect(updatePassword(resetForm())).rejects.toThrow("/login?error=password-sign-out");
  });
});
