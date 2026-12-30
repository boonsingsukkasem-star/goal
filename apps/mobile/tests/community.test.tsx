import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import { goalApi } from "@/lib/api";
import CommunityScreen from "../app/community";

jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: { user: { id: "member" } }, loading: false }),
}));
jest.mock("@/lib/notifications/register", () => ({ registerPushAfterFollow: jest.fn() }));
jest.mock("@/lib/api", () => ({
  goalApi: {
    listMyFavorites: jest.fn(async () => {
      throw new Error("network");
    }),
    listMyMatchFollows: jest.fn(async () => ({
      data: [
        {
          fixtureId: 23,
          liveAlertsDuringQuietHours: false,
          notificationsEnabled: true,
          fixture: {
            league: { name: "Championship" },
            participants: [{ team: { name: "United" } }, { team: { name: "City" } }],
          },
        },
      ],
    })),
    getPersonalizedFootballFeed: jest.fn(async () => ({ data: [] })),
    getNotificationPreferences: jest.fn(async () => ({
      quietHoursEnabled: false,
      timezone: "Asia/Bangkok",
      quietHoursStart: "22:00",
      quietHoursEnd: "07:00",
    })),
    listMyNotifications: jest.fn(async () => ({ data: [], nextCursor: null })),
    followMatch: jest.fn(async () => ({})),
  },
}));

describe("CommunityScreen", () => {
  it("preserves match settings and keeps follow controls available if favorites are unavailable", async () => {
    const screen = await renderRouter({ index: CommunityScreen });
    await waitFor(() => expect(screen.getByText(/โหลดรายการโปรดไม่ได้/)).toBeTruthy());
    expect(screen.queryByText("ยังไม่มีรายการโปรด")).toBeNull();
    expect(screen.getByText("United vs City")).toBeTruthy();
    await fireEvent(screen.getByLabelText("แจ้งผลสดช่วงงดรบกวน 23"), "valueChange", true);
    await waitFor(() =>
      expect(goalApi.followMatch).toHaveBeenCalledWith(23, {
        notificationsEnabled: true,
        liveAlertsDuringQuietHours: true,
      }),
    );
  });
});
