// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ApiRequestError } from "@goal-app/api-client";
import { FavoriteButton } from "./favorite-button";

const add = vi.hoisted(() => vi.fn());
vi.mock("./use-community-user", () => ({ useCommunityUser: () => "member" }));
vi.mock("@goal-app/api-client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listMyFavorites: async () => ({ data: [] }),
  addMyFavorite: add,
}));
it("distinguishes a full favorites list from a retryable rate limit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  add
    .mockRejectedValueOnce(new ApiRequestError("limit", 429, "FAVORITES_FULL"))
    .mockRejectedValueOnce(new ApiRequestError("throttled", 429, "RATE_LIMITED"));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<FavoriteButton entityType="team" entityId={22} />));
    const button = host.querySelector("button")!;
    await act(async () => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain("100 รายการ");
    expect(host.querySelector('a[href="/community"]')).toBeTruthy();
    await act(async () => button.click());
    expect(host.textContent).not.toContain("100 รายการ");
    expect(host.textContent).toContain("กรุณาลองใหม่");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
