import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/env", () => ({ hasSupabasePublicEnvironment: () => true }));
vi.mock("@/lib/supabase/providers", () => ({ getAuthProviders: async () => ({ providers: [] }) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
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
