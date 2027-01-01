import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const readCookie = vi.hoisted(() => vi.fn().mockReturnValue({ value: "fan" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: readCookie }) }));
vi.mock("@/lib/supabase/env", () => ({ hasSupabasePublicEnvironment: () => true }));
const providers = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ providers: [], email: true, signup: true }),
);
vi.mock("@/lib/supabase/providers", () => ({ getAuthProviders: providers }));
const getUser = vi.hoisted(() => vi.fn().mockResolvedValue({ data: { user: null } }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser },
  }),
}));
vi.mock("@/lib/auth/actions", () => ({
  continueWithProvider: vi.fn(),
  requestPasswordReset: vi.fn(),
  resendConfirmation: vi.fn(),
  signInWithPassword: vi.fn(),
  signUpWithPassword: vi.fn(),
  updatePassword: vi.fn(),
}));

import LoginPage from "./page";

it.each(["signin", "signup", "resend", "forgot"])(
  "only shows enabled alternatives for %s when email is disabled",
  async (mode) => {
    providers.mockResolvedValueOnce({ providers: ["google"], email: false, signup: false });
    const html = renderToStaticMarkup(
      await LoginPage({ searchParams: Promise.resolve({ mode, next: "/match/42" }) }),
    );
    expect(html).toContain("เข้าสู่ระบบด้วย Google");
    expect(html).toContain('value="/match/42"');
    expect(html).not.toContain('name="email"');
    expect(html).not.toContain("mode=signup");
    expect(html).not.toContain("mode=resend");
  },
);
it("removes signup links and handles bookmarked signup when new accounts are disabled", async () => {
  providers.mockResolvedValueOnce({ providers: [], email: true, signup: false });
  const html = renderToStaticMarkup(
    await LoginPage({ searchParams: Promise.resolve({ mode: "signup" }) }),
  );
  expect(html).toContain("เข้าสู่ระบบ Goal");
  expect(html).not.toContain('name="displayName"');
  expect(html).not.toContain("mode=signup");
  expect(html).toContain("mode=forgot");
});
it("offers a route back to public scores when all login methods are off", async () => {
  providers.mockResolvedValueOnce({ providers: [], email: false, signup: false });
  const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("กลับไปดูผลการแข่งขัน");
  expect(html).not.toContain('name="password"');
});

it("offers a new signup link after expiry without making the user resubmit a password", async () => {
  const render = async (mode?: string) =>
    renderToStaticMarkup(
      await LoginPage({
        searchParams: Promise.resolve({ mode, error: "callback", next: "/match/42" }),
      }),
    );
  expect(await render()).toContain('href="/login?mode=resend&amp;next=%2Fmatch%2F42"');
  const html = await render("resend");
  expect(html).toContain("ส่งลิงก์ยืนยันอีเมลอีกครั้ง");
  expect(html.match(/<button\b[^>]*>/)?.[0]).toContain("whitespace-normal");
  expect(html).toContain('name="email"');
  expect(html).not.toContain('name="password"');
  expect(html).toMatch(/name="next"[^>]*value="\/match\/42"/);
});

it("only applies new-password length rules to signup and reset", async () => {
  const render = async (mode?: string) =>
    renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ mode }) }));
  expect(await render()).not.toMatch(/minLength="8"/i);
  expect(await render("signup")).toMatch(/minLength="8"/i);
});

it("keeps a failed sign-out visible when the session is still active", async () => {
  getUser.mockResolvedValueOnce({ data: { user: { id: "fan" } } });
  await expect(
    LoginPage({ searchParams: Promise.resolve({ error: "sign-out" }) }),
  ).rejects.toMatchObject({
    digest: expect.stringContaining("/account?error=sign-out"),
  });
});

it("warns when a stale recovery form meets an active session, without forwarding its next path", async () => {
  getUser.mockResolvedValueOnce({ data: { user: { id: "another-fan" } } });
  const html = renderToStaticMarkup(
    await LoginPage({
      searchParams: Promise.resolve({ mode: "forgot", error: "reset-session", next: "/match/42" }),
    }),
  );
  expect(html).toContain("กรุณาออกจากระบบก่อนขอลิงก์ใหม่");
  expect(html).toContain('href="/account"');
  expect(html).not.toContain("/match/42");
});

it("warns about incomplete revocation after password reset when the cookie has been cleared", async () => {
  const html = renderToStaticMarkup(
    await LoginPage({ searchParams: Promise.resolve({ error: "password-sign-out" }) }),
  );
  expect(html).toContain("เปลี่ยนรหัสผ่านแล้ว");
  expect(html).toContain("ทุกอุปกรณ์");
});

it.each([
  ["email-delivery", "ยังส่งอีเมลไปยังที่อยู่นี้ไม่ได้"],
  ["auth-rate-limit", "ส่งคำขอถี่เกินไป"],
  ["auth-unavailable", "เชื่อมต่อระบบบัญชีไม่ได้"],
  ["password-reused", "กรุณาใช้รหัสผ่านใหม่ที่ต่างจากรหัสเดิม"],
])("explains %s and preserves the requested match", async (error, message) => {
  const html = renderToStaticMarkup(
    await LoginPage({ searchParams: Promise.resolve({ error, next: "/match/42" }) }),
  );
  expect(html).toContain(message);
  expect(html).toContain('value="/match/42"');
});
it("renders a generic notice for an unknown error and keeps the requested match", async () => {
  const html = renderToStaticMarkup(
    await LoginPage({
      searchParams: Promise.resolve({
        error: "__proto__",
        message: "constructor",
        next: "/match/42",
      }),
    }),
  );
  expect(html).toContain("ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง");
  expect(html).toContain('value="/match/42"');
});

it.each([null, { id: "different-user" }])(
  "rejects a stale recovery cookie before collecting a new password (case %#)",
  async (user) => {
    getUser.mockResolvedValueOnce({ data: { user } });
    await expect(
      LoginPage({ searchParams: Promise.resolve({ mode: "reset", next: "/match/42" }) }),
    ).rejects.toMatchObject({
      digest: expect.stringContaining(
        user
          ? "/login?error=reset-session&mode=forgot;"
          : "/login?error=reset-session&mode=forgot&next=%2Fmatch%2F42;",
      ),
    });
  },
);
it("retains the destination through the forgot-password link and both reset forms", async () => {
  const render = async (mode?: string) =>
    renderToStaticMarkup(
      await LoginPage({
        searchParams: Promise.resolve({ next: "/match/42", mode }),
      }),
    );
  expect(await render()).toContain('href="/login?mode=forgot&amp;next=%2Fmatch%2F42"');
  for (const mode of ["forgot", "reset"]) {
    if (mode === "reset") getUser.mockResolvedValueOnce({ data: { user: { id: "fan" } } });
    const html = await render(mode);
    if (mode === "reset") expect(html).toMatch(/name="resetOwner"[^>]*value="fan"/);
    expect(html).toMatch(/name="next"[^>]*value="\/match\/42"/);
  }
});

it.each(["network", "throttled", "unavailable"])(
  "keeps a retry link without collecting a password on %s errors",
  async (cause) => {
    if (cause === "network") getUser.mockRejectedValueOnce(new Error("private transport details"));
    else
      getUser.mockResolvedValueOnce({
        data: { user: null },
        error: { status: cause === "throttled" ? 429 : 503 },
      });
    const html = renderToStaticMarkup(
      await LoginPage({ searchParams: Promise.resolve({ mode: "reset", next: "/match/42" }) }),
    );
    expect(html).toContain('href="/login?mode=reset&amp;next=%2Fmatch%2F42"');
    expect(html).not.toContain('name="password"');
    expect(html).not.toContain("private transport details");
  },
);

it.each(["signin", "signup", "resend", "forgot", "reset"])(
  "keeps English and the selected match through %s",
  async (mode) => {
    if (mode === "reset") getUser.mockResolvedValueOnce({ data: { user: { id: "fan" } } });
    const html = renderToStaticMarkup(
      await LoginPage({
        searchParams: Promise.resolve({
          mode,
          next: "/match/42?tab=ai&language=en&newsLanguage=th",
        }),
      }),
    );
    expect(html).toContain('lang="en"');
    expect(html).toContain('value="/match/42?tab=ai&amp;language=en&amp;newsLanguage=th"');
    expect(html).not.toMatch(/[ก-๛]/);
    if (mode === "signup") expect(html).toContain("Get help");
    if (mode === "signin") expect(html).toContain("Sign In To Goal");
    expect(html).toContain(mode === "reset" ? "Confirm Password" : "Email Address");
    if (mode === "resend") expect(html).toContain("Resend confirmation email");
  },
);

it.each([
  ["error", "callback", "expired"],
  ["error", "auth-rate-limit", "Too many requests"],
  ["error", "password-sign-out", "all devices"],
  ["error", "__proto__", "Please try again"],
  ["message", "check-email", "Check your email"],
  ["message", "reset-email", "this browser"],
  ["message", "password-updated", "Password updated"],
])("localizes %s %s for an English destination", async (key, value, expected) => {
  const html = renderToStaticMarkup(
    await LoginPage({ searchParams: Promise.resolve({ next: "/news?language=en", [key]: value }) }),
  );
  expect(html).toContain(expected);
  expect(html).not.toMatch(/[ก-๛]/);
});

it("ignores the language and destination of a forged return path", async () => {
  const html = renderToStaticMarkup(
    await LoginPage({
      searchParams: Promise.resolve({ next: "https://other.invalid/news?language=en" }),
    }),
  );
  expect(html).toContain('lang="th"');
  expect(html).not.toContain("other.invalid");
});

it("preserves a safe destination after the recovery cookie and session both expire", async () => {
  readCookie.mockReturnValueOnce(undefined);
  await expect(
    LoginPage({ searchParams: Promise.resolve({ mode: "reset", next: "/news?language=en" }) }),
  ).rejects.toMatchObject({
    digest: expect.stringContaining(
      "/login?error=reset-session&mode=forgot&next=%2Fnews%3Flanguage%3Den;",
    ),
  });
});

it("uses the primary action, destructive alerts and muted success details for email flows", async () => {
  const render = async (params: { message?: string; error?: string }) =>
    renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(params) }));
  const failed = await render({ error: "invalid-credentials" });
  const action = failed.match(/<button\b[^>]*>/)?.[0];
  expect(action).toContain("bg-primary");
  expect(action).toContain("text-primary-foreground");
  expect(action).toContain("disabled:opacity-50");
  const error = failed.match(/<div[^>]*data-slot="alert"[^>]*>/)?.[0];
  expect(error).toContain("border-destructive/60");
  expect(error).toContain("bg-destructive/10");
  expect(error).toContain("text-destructive");
  const sent = await render({ message: "check-email" });
  const status = sent.match(/<div[^>]*data-slot="alert"[^>]*>/)?.[0];
  expect(status).toContain('role="status"');
  expect(status).toContain("border-primary/40");
  expect(status).toContain("bg-primary/5");
  expect(sent.match(/<div[^>]*data-slot="alert-description"[^>]*>/)?.[0]).toContain(
    "text-muted-foreground",
  );
});

it.each([
  ["signin", "เข้าสู่ระบบ Goal", "ลืมรหัสผ่าน", "กรอกอีเมล"],
  ["signup", "สร้างบัญชี Goal", "ชื่อที่แสดง", "สมัครสมาชิก"],
  ["forgot", "ลืมรหัสผ่าน", "กรอกอีเมล", "ส่งลิงก์ตั้งรหัสผ่านใหม่"],
  ["resend", "ยืนยันอีเมล", "กรอกอีเมล", "ส่งลิงก์ยืนยันอีเมลอีกครั้ง"],
  ["reset", "ตั้งรหัสผ่านใหม่", "ยืนยันรหัสผ่านใหม่", "บันทึกรหัสผ่านใหม่"],
])(
  "renders Thai email controls and errors for %s without unconfigured providers",
  async (mode, title, field, action) => {
    if (mode === "reset") getUser.mockResolvedValueOnce({ data: { user: { id: "fan" } } });
    const html = renderToStaticMarkup(
      await LoginPage({
        searchParams: Promise.resolve({
          mode,
          next: "/match/42?tab=ai&language=th",
          error: "auth-rate-limit",
        }),
      }),
    );
    expect(html).toContain('lang="th"');
    for (const text of [title, field, action, "ส่งคำขอถี่เกินไป"]) expect(html).toContain(text);
    expect(html).not.toMatch(
      /Email Address|Enter your|Forgot\?|Sign In|Sign up|Display Name|New Password|Authentication error|Google|Facebook|Apple/,
    );
    expect(html).toContain('value="/match/42?tab=ai&amp;language=th"');
  },
);

it.each(["followed-matches", "notification-history"])(
  "keeps English before the Community anchor %s",
  async (section) => {
    const next = "/community?language=en#" + section;
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ next }) }));
    expect(html).toContain('lang="en"');
    expect(html).toContain('value="' + next + '"');
    expect(html).toContain("mode=forgot&amp;next=" + encodeURIComponent(next));
  },
);
