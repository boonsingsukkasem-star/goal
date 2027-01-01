import { ApiRequestError, type FanHeatmapResponse } from "@goal-app/api-client";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter } from "expo-router/testing-library";
import { useLocalSearchParams } from "expo-router";
import { AppState, Text } from "react-native";

import { MatchCommunityPanel } from "@/components/match/match-community-panel";
import { goalApi } from "@/lib/api";
import { registerPushAfterFollow } from "@/lib/notifications/register";

jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: { user: { id: "member" } } }),
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "member" }, access_token: "member-token" } },
      }),
    },
    channel: () => ({ on: () => ({ subscribe: () => null }) }),
  }),
}));
jest.mock("@/lib/notifications/register", () => ({ registerPushAfterFollow: jest.fn() }));
jest.mock("@/lib/api", () => ({
  goalApi: {
    followMatch: jest.fn(),
    listMyMatchFollows: jest.fn(async () => ({ data: [] })),
    getMatchFanHeatmap: jest.fn(),
    cheerForMatchTeam: jest.fn(),
  },
}));

function totals(count: number): FanHeatmapResponse {
  return {
    fixtureId: 42,
    totalSupporters: count,
    updatedAt: null,
    teams: [
      { teamId: 1, supporters: count, percentage: count ? 100 : 0 },
      { teamId: 2, supporters: 0, percentage: 0 },
    ],
  };
}
function renderMatch(hours: number) {
  const startsAt = new Date(Date.now() + hours * 3_600_000).toISOString();
  return renderRouter({
    community: function Community() {
      return <Text>{useLocalSearchParams().section}</Text>;
    },
    index: () => (
      <MatchCommunityPanel
        fixtureId={42}
        startsAt={startsAt}
        teams={[
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ]}
      />
    ),
  });
}

describe("match fan presence", () => {
  const initialState = AppState.currentState;
  beforeEach(() => {
    jest.useFakeTimers();
    AppState.currentState = "active";
    jest.clearAllMocks();
    jest.mocked(goalApi.getMatchFanHeatmap).mockResolvedValue(totals(0));
    jest.mocked(goalApi.cheerForMatchTeam).mockResolvedValue(totals(1));
  });
  afterEach(() => {
    AppState.currentState = initialState;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("links a full match list to Community without changing status or requesting push", async () => {
    jest
      .mocked(goalApi.followMatch)
      .mockRejectedValueOnce(new ApiRequestError("limit", 429, "MATCH_FOLLOWS_FULL"));
    const screen = await renderMatch(25);
    expect(goalApi.listMyMatchFollows).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { authorization: "Bearer member-token" },
        signal: expect.anything(),
      }),
    );
    await fireEvent.press(screen.getByRole("button", { name: "ติดตาม" }));
    expect(screen.getByText(/200 แมตช์/)).toBeTruthy();
    expect(screen.getByText("จัดการแมตช์ที่ติดตาม")).toBeTruthy();
    expect(screen.getByRole("button", { name: "ติดตาม" })).toBeTruthy();
    expect(registerPushAfterFollow).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("จัดการแมตช์ที่ติดตาม"));
    expect(screen.getByText("follows")).toBeTruthy();
  });
  it.each([null, "disabled", "unsupported", "channel-blocked", "inbox-only"] as const)(
    "follows without claiming unavailable notifications are enabled (%s)",
    async (status) => {
      const enabled = status !== null;
      jest.mocked(goalApi.followMatch).mockResolvedValueOnce({
        active: true,
        fixtureId: 42,
        follow: {
          fixtureId: 42,
          notificationsEnabled: enabled,
          liveAlertsDuringQuietHours: true,
          createdAt: "2026-12-31T00:00:00Z",
          updatedAt: "2026-12-31T01:00:00Z",
        },
      });
      if (enabled) jest.mocked(registerPushAfterFollow).mockResolvedValueOnce(status);
      const screen = await renderMatch(25);
      await fireEvent.press(screen.getByRole("button", { name: "ติดตาม" }));
      expect(goalApi.followMatch).toHaveBeenCalledWith(
        42,
        {},
        { headers: { authorization: "Bearer member-token" } },
      );
      expect(screen.getByRole("button", { name: "ติดตามแล้ว ✓" })).toBeTruthy();
      if (enabled) {
        expect(registerPushAfterFollow).toHaveBeenCalledWith("member");
        expect(
          screen.getByText(
            status === "inbox-only"
              ? /ดูการแจ้งเตือนได้ในชุมชน/
              : status === "disabled"
                ? /คุณปิดการแจ้งเตือนบนอุปกรณ์นี้ไว้/
                : status === "channel-blocked"
                  ? /เปิดช่อง Match updates/
                  : /ติดตามแมตช์แล้ว.*ไม่รองรับ/,
          ),
        ).toBeTruthy();
        if (status === "inbox-only") {
          await fireEvent.press(screen.getByText("เปิดกล่องแจ้งเตือน"));
          expect(screen.getByText("inbox")).toBeTruthy();
        }
      } else expect(registerPushAfterFollow).not.toHaveBeenCalled();
    },
  );

  it.each([-13, 25])(
    "still offers Follow but does not poll or post %s hours from kickoff",
    async (hours) => {
      const screen = await renderMatch(hours);
      expect(screen.getByRole("button", { name: "ติดตาม" })).toBeTruthy();
      await fireEvent.press(screen.getByText("A"));
      expect(goalApi.getMatchFanHeatmap).not.toHaveBeenCalled();
      expect(goalApi.cheerForMatchTeam).not.toHaveBeenCalled();
      expect(screen.getByText(/เปิดให้เชียร์ตั้งแต่/)).toBeTruthy();
    },
  );

  it("ignores a late read that would erase a fresh cheer", async () => {
    let finish!: (next: FanHeatmapResponse) => void;
    jest.mocked(goalApi.getMatchFanHeatmap).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const screen = await renderMatch(0);
    await fireEvent.press(screen.getByText("A"));
    await act(async () => {
      finish(totals(0));
    });
    expect(screen.getByText("A ✓")).toBeTruthy();
    expect(screen.getByText("100%")).toBeTruthy();
    expect(goalApi.cheerForMatchTeam).toHaveBeenCalledTimes(1);
  });

  it("stops refreshing and renewing in the background", async () => {
    const subscription = jest.spyOn(AppState, "addEventListener");
    const screen = await renderMatch(0);
    await fireEvent.press(screen.getByText("A"));
    const initial = jest.mocked(goalApi.getMatchFanHeatmap).mock.calls.length;
    await act(async () => {
      for (const [event, listener] of subscription.mock.calls)
        if (event === "change") listener("background");
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(250_000);
    });
    expect(goalApi.cheerForMatchTeam).toHaveBeenCalledTimes(1);
    expect(goalApi.getMatchFanHeatmap).toHaveBeenCalledTimes(initial);
  });

  it("closes the inclusive cheer window as time passes", async () => {
    const screen = await renderMatch(-12);
    expect(goalApi.getMatchFanHeatmap).toHaveBeenCalledTimes(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    await fireEvent.press(screen.getByText("A"));
    expect(goalApi.cheerForMatchTeam).not.toHaveBeenCalled();
    expect(screen.getByText(/เปิดให้เชียร์ตั้งแต่/)).toBeTruthy();
  });
});
