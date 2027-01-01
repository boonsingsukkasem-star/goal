vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  vi.stubGlobal("AsyncLocalStorage", AsyncLocalStorage);
});
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("@/lib/supabase/env", () => ({
  hasSupabasePublicEnvironment: () => true,
  getSupabasePublicEnvironment: () => ({ url: "https://example.invalid", key: "public" }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getClaims: async () => {
        throw new Error("offline");
      },
    },
  }),
}));
import { config, proxy } from "./proxy";

it.each(["/login", "/login?mode=reset", "/login?mode=forgot", "/auth/callback", "/account"])(
  "runs session refresh before rendering %s",
  (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
  },
);

it("keeps public scores reachable if session refresh throws", async () => {
  const response = await proxy(new NextRequest("https://goal.invalid/match/42"));
  expect(response.headers.get("x-middleware-next")).toBe("1");
  expect(response.headers.has("set-cookie")).toBe(false);
});
