import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const getUser = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    data: {
      user: {
        id: "user",
        user_metadata: { picture: "https://example.com/provider.jpg" },
        app_metadata: {},
      },
    },
  }),
);
const getSession = vi.hoisted(() =>
  vi
    .fn()
    .mockResolvedValue({ data: { session: { user: { id: "user" }, access_token: "session" } } }),
);
const { getProfile, single, abortSignal } = vi.hoisted(() => ({
  getProfile: vi.fn(),
  single: vi.fn(),
  abortSignal: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ goalApi: () => ({ getMyProfile: getProfile }) }));
vi.mock("@/lib/supabase/env", () => ({ hasSupabasePublicEnvironment: () => true }));
vi.mock("@/lib/supabase/providers", () => ({ getAuthProviders: async () => ({ providers: [] }) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser, getSession },
    from: () => ({
      select: () => ({ eq: () => ({ abortSignal: abortSignal.mockReturnValue({ single }) }) }),
    }),
  }),
}));
vi.mock("./account-dashboard", () => ({ AccountDashboard: () => null }));

import AccountPage from "./page";

describe("Account avatar", () => {
  it("bounds the API and database reads independently and still renders on timeout", async () => {
    getProfile.mockRejectedValueOnce(new Error("timeout"));
    single.mockRejectedValueOnce(new Error("offline"));
    const page = await AccountPage({ searchParams: Promise.resolve({}) });
    expect(page.props.profileAvailable).toBe(false);
    const first = getProfile.mock.lastCall?.[0].signal;
    expect(first).toBeInstanceOf(AbortSignal);
    expect(abortSignal.mock.lastCall?.[0]).toBeInstanceOf(AbortSignal);
    expect(abortSignal.mock.lastCall?.[0]).not.toBe(first);
  });
  it("keeps the exact missing name and avoids a second profile read when the API is available", async () => {
    single.mockClear();
    getProfile.mockResolvedValueOnce({ id: "user", displayName: null, avatarUrl: null });
    const page = await AccountPage({ searchParams: Promise.resolve({}) });
    expect(page.props.user.displayName).toBeNull();
    expect(single).not.toHaveBeenCalled();
  });
  it("never shows profile data returned for another user", async () => {
    getProfile.mockResolvedValueOnce({ id: "other", displayName: "Private" });
    single.mockResolvedValueOnce({ data: { display_name: "Local" } });
    const page = await AccountPage({ searchParams: Promise.resolve({}) });
    expect(page.props.user.displayName).toBe("Local");
  });
  it("keeps a cleared profile image empty instead of restoring the provider image", async () => {
    getProfile.mockResolvedValue({ avatarUrl: null });
    single.mockResolvedValue({ data: { avatar_url: null } });
    const page = await AccountPage({ searchParams: Promise.resolve({}) });
    expect(page.props.user.avatarUrl).toBeNull();
  });
  it("uses provider metadata only if both profile reads are unavailable", async () => {
    getProfile.mockRejectedValue(new Error("offline"));
    single.mockResolvedValue({ data: null });
    const page = await AccountPage({ searchParams: Promise.resolve({}) });
    expect(page.props.user.avatarUrl).toBe("https://example.com/provider.jpg");
    expect(page.props.profileAvailable).toBe(false);
  });
});

describe("Account verification", () => {
  it.each(["offline", "busy", "no token"])(
    "offers a retry without reading profile data when %s",
    async (cause) => {
      getProfile.mockClear();
      single.mockClear();
      if (cause === "offline") getUser.mockRejectedValueOnce(new Error("internal detail"));
      if (cause === "busy")
        getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 429 } });
      if (cause === "no token") getSession.mockRejectedValueOnce(new Error("internal detail"));
      const html = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve({}) }));
      expect(html).toContain('role="alert"');
      expect(html).toContain('href="/account"');
      expect(html).not.toContain("internal detail");
      expect(getProfile).not.toHaveBeenCalled();
      expect(single).not.toHaveBeenCalled();
    },
  );
  it("still requires login for an expired session", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
    await expect(AccountPage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining(";/login;"),
    });
  });
});
