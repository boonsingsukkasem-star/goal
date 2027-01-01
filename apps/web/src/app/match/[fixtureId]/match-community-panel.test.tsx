// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ApiRequestError } from "@goal-app/api-client";
import { canCheer } from "@goal-app/config";
import { MatchCommunityPanel } from "./match-community-panel";
import { MatchViewContext } from "./match-view";

vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "fan" }, access_token: "fan-token" } },
      }),
    },
  }),
}));
const api = vi.hoisted(() => ({
  user: vi.fn<() => string | null>(() => null),
  follow: vi.fn(),
  list: vi.fn(async () => ({ data: [] })),
}));
vi.mock("@/components/community/use-community-user", () => ({ useCommunityUser: api.user }));
vi.mock("@goal-app/api-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listMyMatchFollows: api.list,
  followMatch: api.follow,
}));

describe("MatchCommunityPanel", () => {
  it("uses the server's settings when another device already followed the match", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    api.user.mockReturnValue("fan");
    api.follow.mockResolvedValueOnce({ active: true, follow: { notificationsEnabled: false } });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <MatchCommunityPanel fixtureId={42} startsAt="2020-01-01T02:00:00Z" teams={[]} />,
        ),
      );
      await act(async () =>
        [...host.querySelectorAll("button")]
          .find((button) => button.textContent === "Follow match")!
          .click(),
      );
      expect(api.list).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { authorization: "Bearer fan-token" },
          signal: expect.anything(),
        }),
      );
      expect(api.follow).toHaveBeenCalledExactlyOnceWith(
        42,
        {},
        { headers: { authorization: "Bearer fan-token" } },
      );
      expect(host.textContent).toContain("Following ✓");
    } finally {
      act(() => root.unmount());
      api.user.mockReturnValue(null);
      vi.unstubAllGlobals();
    }
  });
  it.each(["th", "en"] as const)(
    "shows how to free a match slot without confirming the follow (%s)",
    async (language) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      api.user.mockReturnValue("fan");
      api.follow.mockRejectedValueOnce(new ApiRequestError("limit", 429, "MATCH_FOLLOWS_FULL"));
      const host = document.createElement("div");
      const root = createRoot(host);
      try {
        await act(async () =>
          root.render(
            <MatchViewContext.Provider value={{ tab: "overview", language }}>
              <MatchCommunityPanel fixtureId={42} startsAt="2020-01-01T02:00:00Z" teams={[]} />
            </MatchViewContext.Provider>,
          ),
        );
        await act(async () => host.querySelector("button")!.click());
        expect(host.textContent).toContain(language === "en" ? "200 matches" : "200 แมตช์");
        expect(host.querySelector("a")?.getAttribute("href")).toBe(
          language === "en"
            ? "/community?language=en#followed-matches"
            : "/community#followed-matches",
        );
        expect(host.textContent).not.toContain("Following ✓");
      } finally {
        act(() => root.unmount());
        api.user.mockReturnValue(null);
        api.follow.mockReset();
        vi.unstubAllGlobals();
      }
    },
  );
  it("keeps the lineup destination when following from an alert requires login", () => {
    const html = renderToStaticMarkup(
      <MatchViewContext.Provider value={{ tab: "lineups", language: "en" }}>
        <MatchCommunityPanel fixtureId={42} startsAt="2020-01-01T02:00:00Z" teams={[]} />
      </MatchViewContext.Provider>,
    );
    expect(html).toContain("Sign in to follow and cheer");
    expect(html).not.toMatch(/[ก-๛]/);
    expect(html).toContain("next=%2Fmatch%2F42%3Ftab%3Dlineups%26language%3Den");
  });
  it("renders the anonymous aggregate boundary and signed-in actions", () => {
    const html = renderToStaticMarkup(
      createElement(MatchCommunityPanel, {
        fixtureId: 42,
        startsAt: "2020-01-01T02:00:00Z",
        teams: [
          { id: 101, name: "Home FC" },
          { id: 102, name: "Away FC" },
        ],
      }),
    );

    expect(html).toContain("แสดงเฉพาะยอดรวม");
    expect(html).toContain("เปิดให้เชียร์ตั้งแต่ 24 ชั่วโมงก่อนแข่ง");
    expect(html).toContain("Home FC");
    expect(html).toContain("Away FC");
    expect(html).toContain('href="/login?next=/match/42"');
    expect(html).not.toContain("userId");
  });
});

describe("cheer window", () => {
  it("uses the same inclusive window as cheer_for_fixture", () => {
    const start = "2026-12-30T00:00:00Z";
    const now = Date.parse(start);
    expect(canCheer(start, now - 24 * 3_600_000 - 1)).toBe(false);
    expect(canCheer(start, now - 24 * 3_600_000)).toBe(true);
    expect(canCheer(start, now + 12 * 3_600_000)).toBe(true);
    expect(canCheer(start, now + 12 * 3_600_000 + 1)).toBe(false);
  });
});
