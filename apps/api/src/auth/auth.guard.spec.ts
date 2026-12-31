import type { ExecutionContext } from "@nestjs/common";
import { ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { AuthGuard, type AuthenticatedRequest } from "./auth.guard";
import type { SupabaseAdminService } from "./supabase-admin.service";
import type { SupabaseJwtService } from "./supabase-jwt.service";

function contextFor(request: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe("AuthGuard", () => {
  it("verifies an exact bearer token and attaches the principal", async () => {
    const principal = {
      email: "fan@goal.co.th",
      expiresAt: 1_800_000_000,
      providers: ["email" as const],
      userId: "cb0462e0-bd23-4e9d-a31b-c086f59c6216",
    };
    const jwt = { verify: vi.fn().mockResolvedValue(principal) } as unknown as SupabaseJwtService;
    const chain = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      select: vi.fn().mockReturnThis(),
    };
    const supabase = {
      getClient: () => ({ from: vi.fn().mockReturnValue(chain) }),
    } as unknown as SupabaseAdminService;
    const request = {
      header: vi.fn().mockReturnValue("Bearer valid-token"),
    } as unknown as AuthenticatedRequest;

    await expect(new AuthGuard(jwt, supabase).canActivate(contextFor(request))).resolves.toBe(true);
    expect(jwt.verify).toHaveBeenCalledWith("valid-token");
    expect(request.auth).toEqual({ ...principal, accessToken: "valid-token" });
  });

  it.each(["returned", "thrown"])(
    "reports %s revocation lookup failures as a service outage",
    async (mode) => {
      const jwt = {
        verify: vi.fn().mockResolvedValue({ userId: "fan" }),
      } as unknown as SupabaseJwtService;
      const chain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle:
          mode === "returned"
            ? vi.fn().mockResolvedValue({ error: new Error("backend unavailable") })
            : vi.fn().mockRejectedValue(new Error("transport failure")),
      };
      const supabase = {
        getClient: () => ({ from: () => chain }),
      } as unknown as SupabaseAdminService;
      const request = { header: vi.fn().mockReturnValue("Bearer verified") };
      await expect(
        new AuthGuard(jwt, supabase).canActivate(contextFor(request)),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(request).not.toHaveProperty("auth");
    },
  );

  it("rejects revoked and malformed credentials", async () => {
    const principal = {
      email: "fan@goal.co.th",
      expiresAt: 1_800_000_000,
      providers: ["email" as const],
      userId: "cb0462e0-bd23-4e9d-a31b-c086f59c6216",
    };
    const jwt = { verify: vi.fn().mockResolvedValue(principal) } as unknown as SupabaseJwtService;
    const chain = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { user_id: principal.userId }, error: null }),
      select: vi.fn().mockReturnThis(),
    };
    const supabase = {
      getClient: () => ({ from: vi.fn().mockReturnValue(chain) }),
    } as unknown as SupabaseAdminService;

    await expect(
      new AuthGuard(jwt, supabase).canActivate(
        contextFor({ header: vi.fn().mockReturnValue("Bearer revoked") }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      new AuthGuard(jwt, supabase).canActivate(
        contextFor({ header: vi.fn().mockReturnValue("bearer invalid") }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
