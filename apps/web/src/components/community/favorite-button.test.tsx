// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ApiRequestError } from "@goal-app/api-client";
import { FavoriteButton } from "./favorite-button";

const getSession = vi.hoisted(() =>
  vi.fn(async () => ({
    data: { session: { user: { id: "member" }, access_token: "member-token" } },
  })),
);
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({ auth: { getSession } }),
}));
const list = vi.hoisted(() => vi.fn(async () => ({ data: [] })));
const add = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => vi.fn<() => string | null>(() => "member"));
vi.mock("./use-community-user", () => ({ useCommunityUser: user }));
vi.mock("@goal-app/api-client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listMyFavorites: list,
  addMyFavorite: add,
}));
it("sends a guest back to the chosen league season in English after login", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    user.mockReturnValue(null);
    await act(async () =>
      root.render(<FavoriteButton entityType="league" entityId={7} seasonId={44} en />),
    );
    const login = new URL(host.querySelector("a")!.href);
    expect(login.searchParams.get("next")).toBe("/league/7?seasonId=44&language=en");
    expect(host.textContent).toContain("Sign in");
  } finally {
    user.mockReturnValue("member");
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
it.each([false, true])(
  "distinguishes a full favorites list from a retryable rate limit (en=%s)",
  async (en) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    add
      .mockRejectedValueOnce(new ApiRequestError("limit", 429, "FAVORITES_FULL"))
      .mockRejectedValueOnce(new ApiRequestError("throttled", 429, "RATE_LIMITED"));
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(<FavoriteButton en={en} entityType="team" entityId={22} />),
      );
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { authorization: "Bearer member-token" },
          signal: expect.anything(),
        }),
      );
      const button = host.querySelector("button")!;
      await act(async () => button.click());
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(add).toHaveBeenCalledWith("team", 22, {
        headers: { authorization: "Bearer member-token" },
      });
      expect(host.textContent).toContain(en ? "100 favorites" : "100 รายการ");
      expect(host.querySelector("a")?.getAttribute("href")).toBe(
        en ? "/community?language=en" : "/community",
      );
      await act(async () => button.click());
      expect(host.textContent).not.toContain(en ? "100 favorites" : "100 รายการ");
      expect(host.textContent).toContain(en ? "Please try again" : "กรุณาลองใหม่");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
