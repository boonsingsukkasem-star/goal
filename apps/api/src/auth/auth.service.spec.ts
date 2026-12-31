import { ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { AppleTokenRevocationService } from "./apple-token-revocation.service";
import { AuthService } from "./auth.service";
import type { SupabaseAdminService } from "./supabase-admin.service";
import type { SupabaseUserService } from "./supabase-user.service";

const principal = {
  accessToken: "user-access-token",
  email: "fan@goal.co.th",
  expiresAt: 1_800_000_000,
  providers: ["email" as const],
  userId: "cb0462e0-bd23-4e9d-a31b-c086f59c6216",
};

describe("AuthService", () => {
  const row = {
    user_id: principal.userId,
    display_name: "Fan",
    avatar_url: null,
    locale: "th-TH",
    timezone: "Asia/Tokyo",
    created_at: "2026-08-16T04:00:00Z",
    updated_at: "2026-08-16T04:00:00.123456+00:00",
  };
  const edit = { ownerId: principal.userId, displayName: { before: "Fan", after: "New name" } };
  function profileStore() {
    const chain = {
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
    };
    const userData = { getClient: vi.fn().mockReturnValue({ from: () => chain }) };
    const service = new AuthService(
      {} as SupabaseAdminService,
      userData as unknown as SupabaseUserService,
      {} as AppleTokenRevocationService,
    );
    return { chain, userData, service };
  }
  it("updates only edited fields under the owner and exact database revision, returning other device changes", async () => {
    const { chain, service, userData } = profileStore();
    chain.maybeSingle
      .mockResolvedValueOnce({ data: row, error: null })
      .mockResolvedValueOnce({ data: { ...row, display_name: "New name" }, error: null });
    await expect(service.updateProfile(principal, edit)).resolves.toMatchObject({
      id: principal.userId,
      displayName: "New name",
      timezone: "Asia/Tokyo",
    });
    expect(userData.getClient).toHaveBeenCalledWith(principal);
    expect(chain.update).toHaveBeenCalledExactlyOnceWith({ display_name: "New name" });
    expect(chain.eq.mock.calls).toEqual([
      ["user_id", principal.userId],
      ["user_id", principal.userId],
      ["updated_at", row.updated_at],
    ]);
  });
  it("rejects a stale field before applying any part of the edit", async () => {
    const { chain, service } = profileStore();
    await expect(
      service.updateProfile(principal, {
        ...edit,
        timezone: { before: "Asia/Bangkok", after: "UTC" },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(chain.update).not.toHaveBeenCalled();
  });
  it("detects changes between the check and write without pretending to save", async () => {
    const { chain, service } = profileStore();
    chain.maybeSingle
      .mockResolvedValueOnce({ data: row, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { ...row, display_name: "Another" }, error: null });
    await expect(service.updateProfile(principal, edit)).rejects.toMatchObject({ status: 409 });
    expect(chain.update).toHaveBeenCalledTimes(1);
  });
  it("bounds repeated revision conflicts at two write attempts", async () => {
    const { chain, service } = profileStore();
    for (const revision of ["2026-08-16T04:00:00Z", "2026-08-16T04:00:01Z"]) {
      chain.maybeSingle
        .mockResolvedValueOnce({ data: { ...row, updated_at: revision }, error: null })
        .mockResolvedValueOnce({ data: null, error: null });
    }
    await expect(service.updateProfile(principal, edit)).rejects.toMatchObject({ status: 409 });
    expect(chain.update).toHaveBeenCalledTimes(2);
  });
  it("does not replay a write with an unknown outcome", async () => {
    const { chain, service } = profileStore();
    chain.maybeSingle
      .mockResolvedValueOnce({ data: row, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "network interrupted" } });
    await expect(service.updateProfile(principal, edit)).rejects.toMatchObject({ status: 503 });
    expect(chain.update).toHaveBeenCalledTimes(1);
  });
  it("recognizes a retry of an already committed change without another write", async () => {
    const { chain, service } = profileStore();
    await expect(
      service.updateProfile(principal, { ...edit, displayName: { before: "Older", after: "Fan" } }),
    ).resolves.toMatchObject({ displayName: "Fan" });
    expect(chain.update).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { role: "admin" },
    { displayName: { before: null, after: "  " } },
    { avatarUrl: { before: null, after: "https://user:pass@example.com/a" } },
    { timezone: { before: "UTC", after: "Bad/Zone" } },
    { locale: { before: "th-TH", after: "other" } },
    { avatarUrl: { before: null, after: "http://example.org/avatar" } },
  ])("rejects invalid edits without contacting storage %j", async (input) => {
    const { service, userData } = profileStore();
    await expect(
      service.updateProfile(principal, { ownerId: principal.userId, ...input }),
    ).rejects.toMatchObject({ status: 400 });
    expect(userData.getClient).not.toHaveBeenCalled();
  });
  it("refuses to apply a previous account's draft with a new token", async () => {
    const { service, userData } = profileStore();
    await expect(
      service.updateProfile(principal, {
        ...edit,
        ownerId: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(userData.getClient).not.toHaveBeenCalled();
  });
  it("maps the owner profile without exposing auth internals", async () => {
    const chain = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          avatar_url: null,
          created_at: "2026-08-16T04:00:00.000051+00:00",
          display_name: "Goal Fan",
          locale: "th-TH",
          timezone: "Asia/Bangkok",
          updated_at: "2026-08-16T11:00:01+07:00",
          user_id: principal.userId,
        },
        error: null,
      }),
      select: vi.fn().mockReturnThis(),
    };
    const userData = {
      getClient: () => ({ from: vi.fn().mockReturnValue(chain) }),
    } as unknown as SupabaseUserService;
    const supabase = {} as SupabaseAdminService;
    const apple = { revoke: vi.fn() } as unknown as AppleTokenRevocationService;

    await expect(
      new AuthService(supabase, userData, apple).getProfile(principal),
    ).resolves.toMatchObject({
      displayName: "Goal Fan",
      createdAt: "2026-08-16T04:00:00.000Z",
      updatedAt: "2026-08-16T04:00:01.000Z",
      email: principal.email,
      id: principal.userId,
    });
  });

  it("deletes atomically through the server-only database function", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "request-id", error: null });
    const supabase = { getClient: () => ({ rpc }) } as unknown as SupabaseAdminService;
    const apple = { revoke: vi.fn() } as unknown as AppleTokenRevocationService;

    await expect(
      new AuthService(supabase, {} as SupabaseUserService, apple).deleteAccount(principal),
    ).resolves.toEqual({
      deleted: true,
      providerRevocation: "not_applicable",
    });
    expect(rpc).toHaveBeenCalledWith(
      "delete_authenticated_user",
      expect.objectContaining({ target_user_id: principal.userId }),
    );
  });

  it("does not report success when transactional deletion fails", async () => {
    const supabase = {
      getClient: () => ({ rpc: vi.fn().mockResolvedValue({ data: null, error: new Error("db") }) }),
    } as unknown as SupabaseAdminService;
    const apple = { revoke: vi.fn() } as unknown as AppleTokenRevocationService;
    await expect(
      new AuthService(supabase, {} as SupabaseUserService, apple).deleteAccount(principal),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
