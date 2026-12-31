import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
import { returnPathCookie } from "@/lib/auth/return-path";
import {
  requestPasswordReset,
  resendConfirmation,
  signInWithPassword,
  signUpWithPassword,
} from "@/lib/auth/actions";

const auth = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
  signInWithPassword: vi.fn(),
  resend: vi.fn(),
  resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
  signUp: vi.fn().mockResolvedValue({ data: { user: { id: "fan" }, session: null }, error: null }),
}));
const store = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ auth }) }));
vi.mock("next/headers", () => ({ cookies: async () => store }));

function request(params = "code=test") {
  const req = new NextRequest("https://goal.test/auth/callback?" + params);
  const saved = store.set.mock.calls.find(([name]) => name === returnPathCookie);
  if (saved) req.cookies.set(returnPathCookie, saved[1]);
  return req;
}
async function begin(recovery = true) {
  const form = new FormData();
  form.set("next", "/match/42");
  form.set("email", "MEMBER@example.com");
  form.set("password", "test-password");
  form.set("displayName", "Member");
  await expect((recovery ? requestPasswordReset : signUpWithPassword)(form)).rejects.toThrow();
}
function exchange(recovery = true, id = "fan", email = "member@example.com") {
  const user = { id, email };
  auth.exchangeCodeForSession.mockResolvedValue({
    data: { session: { user }, user, redirectType: recovery ? "recovery" : null },
    error: null,
  });
}
beforeEach(() => {
  store.set.mockClear();
  auth.exchangeCodeForSession.mockReset();
});
it.each([
  [signInWithPassword, auth.signInWithPassword, { status: 503 }, "auth-unavailable", ""],
  [
    signInWithPassword,
    auth.signInWithPassword,
    { code: "invalid_credentials" },
    "invalid-credentials",
    "",
  ],
  [
    signUpWithPassword,
    auth.signUp,
    { code: "email_address_not_authorized" },
    "email-delivery",
    "&mode=signup",
  ],
  [
    resendConfirmation,
    auth.resend,
    { code: "over_email_send_rate_limit" },
    "auth-rate-limit",
    "&mode=resend",
  ],
  [
    requestPasswordReset,
    auth.resetPasswordForEmail,
    { status: 429 },
    "auth-rate-limit",
    "&mode=forgot",
  ],
] as const)(
  "preserves a safe retry destination without provider messages (case %#)",
  async (action, method, error, reason, mode) => {
    const form = new FormData();
    form.set("next", "/match/42?tab=stats");
    form.set("email", "member@example.com");
    form.set("displayName", "Member");
    form.set("password", "test-password");
    method.mockResolvedValueOnce({ data: {}, error: { ...error, message: "private details" } });
    await expect(action(form)).rejects.toMatchObject({
      digest: expect.stringContaining(
        "/login?error=" + reason + "&next=%2Fmatch%2F42%3Ftab%3Dstats" + mode + ";",
      ),
    });
    expect(store.set).not.toHaveBeenCalled();
  },
);
it("keeps the resend form available when a confirmation link has expired", async () => {
  await begin(false);
  const result = await GET(request("error_code=otp_expired"));
  expect(result.headers.get("location")).toBe(
    "https://goal.test/login?error=callback&mode=resend&next=%2Fmatch%2F42",
  );
});
it("resends an unconfirmed email without exposing it in a redirect and returns only its owner", async () => {
  const form = new FormData();
  form.set("email", "MEMBER@example.com");
  form.set("password", "example-password");
  form.set("next", "/match/42");
  auth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed" } });
  await expect(signInWithPassword(form)).rejects.toMatchObject({
    digest: expect.stringContaining(
      "/login?error=email-not-confirmed&next=%2Fmatch%2F42&mode=resend;",
    ),
  });
  auth.resend.mockResolvedValue({ error: null });
  await expect(resendConfirmation(form)).rejects.toMatchObject({
    digest: expect.stringContaining("/login?message=check-email&next=%2Fmatch%2F42;"),
  });
  expect(auth.resend).toHaveBeenCalledWith({
    type: "signup",
    email: "MEMBER@example.com",
    options: { emailRedirectTo: expect.stringMatching(/\/auth\/callback$/) },
  });
  expect(JSON.stringify(store.set.mock.calls)).not.toContain("member@example.com");
  exchange(false);
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/match/42");
  exchange(false, "another", "another@example.com");
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/account");
  exchange(true);
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/login?mode=reset");
});
it("recognizes a verified recovery on the exact callback and resumes only the same email", async () => {
  await begin();
  exchange();
  const response = await GET(request());
  expect(response.headers.get("location")).toBe(
    "https://goal.test/login?mode=reset&next=%2Fmatch%2F42",
  );
  expect(response.cookies.get(returnPathCookie)?.value).toBe("");
  expect(response.headers.get("cache-control")).toContain("no-store");
  exchange(true, "other", "other@example.com");
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/login?mode=reset");
});
it("never treats callback query strings as a recovery signal or an arbitrary redirect", async () => {
  await begin();
  exchange(false);
  expect((await GET(request("code=a&next=%2Flogin%3Fmode%3Dreset"))).headers.get("location")).toBe(
    "https://goal.test/account",
  );
});
it("binds signup to the confirmed identity and separates signup from recovery", async () => {
  await begin(false);
  exchange(false);
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/match/42");
  exchange(false, "other");
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/account");
  exchange();
  expect((await GET(request())).headers.get("location")).toBe("https://goal.test/login?mode=reset");
});
it("retains an allowlisted retry path for a callback error without exchanging an ambiguous code", async () => {
  await begin();
  const result = await GET(request("error=access_denied&code=a&next=https://example.com"));
  const location = new URL(result.headers.get("location")!);
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("next")).toBe("/match/42");
  expect(location.searchParams.get("mode")).toBe("forgot");
  expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
});
