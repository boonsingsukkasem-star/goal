import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAuthProviders } from "./providers";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("offers only explicitly enabled sign-in methods", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        external: { email: true, google: true, facebook: false, apple: false },
      }),
    ),
  );
  await expect(getAuthProviders()).resolves.toEqual({
    apple: false,
    providers: ["google"],
    email: true,
    signup: true,
  });
});

it("continues to offer email when OAuth settings cannot be retrieved", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await expect(getAuthProviders()).resolves.toEqual({
    apple: false,
    providers: [],
    email: true,
    signup: true,
  });
});

it("distinguishes disabled email from a closed signup policy", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ external: { email: false, google: true } }))
      .mockResolvedValueOnce(Response.json({ external: { email: true }, disable_signup: true })),
  );
  await expect(getAuthProviders()).resolves.toMatchObject({
    email: false,
    signup: false,
    providers: ["google"],
  });
  await expect(getAuthProviders()).resolves.toMatchObject({ email: true, signup: false });
});
