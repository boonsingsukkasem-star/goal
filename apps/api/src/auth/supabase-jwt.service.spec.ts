import { UnauthorizedException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SupabaseJwtService } from "./supabase-jwt.service";

const claims = {
  aud: "authenticated",
  email: "fan@example.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  iss: "https://example.supabase.co/auth/v1",
  role: "authenticated",
  sub: "cb0462e0-bd23-4e9d-a31b-c086f59c6216",
};

function setup(result: unknown) {
  const getClaims = vi.fn().mockResolvedValue(result);
  const jwt = new SupabaseJwtService(
    { get: () => "https://example.supabase.co/" } as never,
    { getClient: () => ({ auth: { getClaims } }) } as never,
  );
  return { getClaims, jwt };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Supabase access tokens", () => {
  it("passes the bearer token directly to the Supabase verifier", async () => {
    const { getClaims, jwt } = setup({ data: { claims }, error: null });
    await expect(jwt.verify("test-token")).resolves.toMatchObject({ userId: claims.sub });
    expect(getClaims).toHaveBeenCalledWith("test-token");
  });

  it.each([
    { iss: "https://different.example/auth/v1" },
    { aud: "anon" },
    { exp: 1 },
    { nbf: claims.exp + 60 },
    { role: "anon" },
  ])("rejects out-of-scope claims %j", async (extra) => {
    const { jwt } = setup({ data: { claims: { ...claims, ...extra } }, error: null });
    await expect(jwt.verify("test-token")).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("never accepts claims after the SDK reports a failure or logs the bearer token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { jwt } = setup({ data: { claims }, error: new Error("private-token") });
    await expect(jwt.verify("private-token")).rejects.toBeInstanceOf(UnauthorizedException);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private-token");
  });
});
