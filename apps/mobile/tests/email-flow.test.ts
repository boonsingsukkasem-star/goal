import { afterAll, beforeAll, expect, it, jest } from "@jest/globals";

import { callbackOwner, exchangeCallback, redirectTo } from "@/lib/auth/oauth";
import type * as SupabaseModule from "@/lib/auth/supabase";
import { createMobileSupabaseClient } from "@/lib/auth/supabase";

// Exercise Supabase Auth and the app's native storage adapter together without
// contacting a project, sending email, or using a real device keychain.
const mockItems = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 7,
  getItemAsync: async (key: string) => mockItems.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockItems.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    mockItems.delete(key);
  },
}));
jest.mock("expo-auth-session", () => ({ makeRedirectUri: () => "goal://auth/callback" }));
jest.mock("expo-web-browser", () => ({ maybeCompleteAuthSession: jest.fn() }));
const user = { id: "00000000-0000-4000-8000-000000000001", email: "fan@example.invalid" };
const requests: { url: URL; body: Record<string, unknown> }[] = [];
let mockClient: ReturnType<typeof createMobileSupabaseClient>;
jest.mock("@/lib/auth/supabase", () => ({
  ...jest.requireActual<typeof SupabaseModule>("@/lib/auth/supabase"),
  getSupabaseClient: () => mockClient,
}));
beforeAll(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask", "setImmediate"] });
  jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    requests.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    const data =
      url.pathname === "/auth/v1/token"
        ? {
            user,
            access_token: "test-access",
            refresh_token: "test-refresh",
            expires_in: 3600,
            token_type: "bearer",
          }
        : url.pathname === "/auth/v1/signup"
          ? user
          : {};
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  mockClient = createMobileSupabaseClient("https://test.example.invalid", "test-only");
});
afterAll(async () => {
  await mockClient?.auth.stopAutoRefresh();
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});
it.each(["signup", "resend", "recover"])(
  "restores the %s session through the native email callback",
  async (kind) => {
    requests.length = 0;
    const client = mockClient;
    const email = user.email;
    const { error } =
      kind === "recover"
        ? await client.auth.resetPasswordForEmail(email, { redirectTo })
        : kind === "signup"
          ? await client.auth.signUp({
              email,
              password: "test-password",
              options: { emailRedirectTo: redirectTo },
            })
          : await client.auth.resend({
              email,
              type: "signup",
              options: { emailRedirectTo: redirectTo },
            });
    expect(error).toBeNull();
    expect(requests[0]?.url.pathname).toBe("/auth/v1/" + kind);
    expect(requests[0]?.url.searchParams.get("redirect_to")).toBe("goal://auth/callback");
    expect(requests[0]?.body.code_challenge).toBeTruthy();
    expect(mockItems.size).toBeGreaterThan(0);
    const code = "test-code-" + kind;
    await expect(exchangeCallback(code)).resolves.toBe(kind === "recover");
    expect(callbackOwner(code)).toBe(user.id);
    expect(requests[1]?.url.searchParams.get("grant_type")).toBe("pkce");
    expect(requests[1]?.body.code_verifier).toBeTruthy();
    expect((await client.auth.getSession()).data.session?.user.id).toBe(user.id);
    await client.auth.signOut({ scope: "local" });
    expect((await client.auth.getSession()).data.session).toBeNull();
  },
);
