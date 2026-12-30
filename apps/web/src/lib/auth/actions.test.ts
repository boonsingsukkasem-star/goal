import { beforeEach, describe, expect, it, vi } from "vitest";

import { signOut, updatePassword } from "./actions";

const auth = vi.hoisted(() => ({
  signOut: vi.fn(),
  getUser: vi.fn().mockResolvedValue({ data: { user: { id: "fan" } } }),
  updateUser: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ auth }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));

function resetForm() {
  const form = new FormData();
  form.set("password", "test-password");
  form.set("passwordConfirmation", "test-password");
  return form;
}

describe("web session logout", () => {
  beforeEach(() => {
    auth.signOut.mockReset().mockResolvedValue({ error: null });
    auth.updateUser.mockReset().mockResolvedValue({ error: null });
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
