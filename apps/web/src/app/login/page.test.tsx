import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/env", () => ({ hasSupabasePublicEnvironment: () => true }));
vi.mock("@/lib/supabase/providers", () => ({ getAuthProviders: async () => ({ providers: [] }) }));
const getUser = vi.hoisted(() => vi.fn().mockResolvedValue({ data: { user: null } }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser },
  }),
}));
vi.mock("@/lib/auth/actions", () => ({
  continueWithProvider: vi.fn(),
  requestPasswordReset: vi.fn(),
  signInWithPassword: vi.fn(),
  signUpWithPassword: vi.fn(),
  updatePassword: vi.fn(),
}));

import LoginPage from "./page";

it("keeps a failed sign-out visible when the session is still active", async () => {
  getUser.mockResolvedValueOnce({ data: { user: { id: "fan" } } });
  await expect(
    LoginPage({ searchParams: Promise.resolve({ error: "sign-out" }) }),
  ).rejects.toMatchObject({
    digest: expect.stringContaining("/account?error=sign-out"),
  });
});

it("warns about incomplete revocation after password reset when the cookie has been cleared", async () => {
  const html = renderToStaticMarkup(
    await LoginPage({ searchParams: Promise.resolve({ error: "password-sign-out" }) }),
  );
  expect(html).toContain("เปลี่ยนรหัสผ่านแล้ว");
  expect(html).toContain("ทุกอุปกรณ์");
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
