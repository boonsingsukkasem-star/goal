import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  requestPasswordReset,
  resendConfirmation,
  signUpWithPassword,
  updatePassword,
} from "@/lib/auth/actions";
import { returnPathCookie } from "@/lib/auth/return-path";
import { resetOwnerCookie } from "@/lib/auth/callback-intent";
import { GET } from "./route";

// Exercise our real Supabase SSR adapter and auth-js across requests. Only
// replace the HTTP boundary and the Next request cookie store.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      if (value) jar.set(name, value);
      else jar.delete(name);
    },
  }),
}));

const user = { id: "00000000-0000-4000-8000-000000000001", email: "fan@example.invalid" };
const requests: { url: URL; method: string; body: Record<string, unknown> }[] = [];
const next = "/match/42?tab=stats&language=en";
beforeEach(() => {
  jar.clear();
  requests.length = 0;
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://goal.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth.example.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-only");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body = request.body ? await request.json() : {};
    requests.push({ url, body, method: request.method });
    switch (url.pathname) {
      case "/auth/v1/signup":
      case "/auth/v1/user":
        return Response.json(user);
      case "/auth/v1/recover":
      case "/auth/v1/resend":
        return Response.json({});
      case "/auth/v1/token":
        return Response.json({
          user,
          access_token: "test-access",
          refresh_token: "test-refresh",
          expires_in: 3600,
          token_type: "bearer",
        });
      case "/auth/v1/logout":
        return new Response(null, { status: 204 });
      default:
        return Response.json({ message: "unexpected request" }, { status: 400 });
    }
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function begin(kind: string, destination = next) {
  const form = new FormData();
  form.set("displayName", "Goal fan");
  form.set("email", user.email);
  form.set("password", "test-password");
  form.set("next", destination);
  const action =
    kind === "recover"
      ? requestPasswordReset
      : kind === "signup"
        ? signUpWithPassword
        : resendConfirmation;
  await expect(action(form)).rejects.toMatchObject({
    digest: expect.stringContaining(
      kind === "recover" ? "message=reset-email" : "message=check-email",
    ),
  });
  expect(requests[0]?.url.pathname).toBe("/auth/v1/" + kind);
  expect(requests[0]?.url.searchParams.get("redirect_to")).toBe("https://goal.test/auth/callback");
  expect(requests[0]?.body.code_challenge).toBeTruthy();
  expect(jar.get(returnPathCookie)).not.toContain(user.email);
}
async function callback() {
  const req = new NextRequest("https://goal.test/auth/callback?code=test-code");
  for (const [name, value] of jar) req.cookies.set(name, value);
  const response = await GET(req);
  for (const cookie of response.cookies.getAll()) {
    if (cookie.value) jar.set(cookie.name, cookie.value);
    else jar.delete(cookie.name);
  }
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(jar.has(returnPathCookie)).toBe(false);
  return new URL(response.headers.get("location")!);
}

it.each(["signup", "resend", "recover"])(
  "uses the saved verifier for %s and only permits a verified reset",
  async (kind) => {
    await begin(kind);
    const target = await callback();
    expect(requests[1]?.url.searchParams.get("grant_type")).toBe("pkce");
    expect(requests[1]?.body.code_verifier).toBeTruthy();
    if (kind !== "recover") {
      expect(target.href).toBe("https://goal.test" + next);
      expect(jar.has(resetOwnerCookie)).toBe(false);
      return;
    }
    expect(target.searchParams.get("mode")).toBe("reset");
    expect(target.searchParams.get("next")).toBe(next);
    expect(jar.get(resetOwnerCookie)).toBe(user.id);
    const form = new FormData();
    form.set("next", next);
    form.set("resetOwner", user.id);
    form.set("password", "new-test-password");
    form.set("passwordConfirmation", "new-test-password");
    await expect(updatePassword(form)).rejects.toMatchObject({
      digest: expect.stringContaining("message=password-updated&next=" + encodeURIComponent(next)),
    });
    expect(requests.some((r) => r.method === "PUT" && r.url.pathname === "/auth/v1/user")).toBe(
      true,
    );
    expect(requests.at(-1)?.url.searchParams.get("scope")).toBe("global");
    expect(jar.has(resetOwnerCookie)).toBe(false);
  },
);
it.each(
  ["signup", "resend", "recover"].flatMap((kind) =>
    ["", "?language=en"].map((language) => ({ kind, language })),
  ),
)(
  "keeps the inbox destination private during $kind ($language) and restores it after verification",
  async ({ kind, language }) => {
    const destination = "/community" + language + "#notification-history";
    await begin(kind, destination);
    const url = await callback();
    if (kind === "recover") expect(url.searchParams.get("next")).toBe(destination);
    else expect(url.href).toBe("https://goal.test" + destination);
  },
);
it("offers another email if the callback opens in a browser without the original cookies", async () => {
  await begin("recover");
  jar.clear();
  const url = await callback();
  expect(url.pathname).toBe("/login");
  expect(url.searchParams.get("error")).toBe("callback");
  expect(requests).toHaveLength(1);
  expect(jar.has(resetOwnerCookie)).toBe(false);
});
