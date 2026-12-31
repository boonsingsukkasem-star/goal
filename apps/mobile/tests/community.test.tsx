import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import type { NotificationPreferences } from "@goal-app/api-client";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Alert, Pressable, Text } from "react-native";

import { goalApi } from "@/lib/api";
import CommunityScreen from "../app/community";

let mockReceive: (() => void) | undefined;
jest.mock("expo-notifications", () => ({
  addNotificationReceivedListener: (fn: () => void) => {
    mockReceive = fn;
    return {
      remove: () => {
        mockReceive = undefined;
      },
    };
  },
}));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: { user: { id: "member" } }, loading: false }),
}));
const mockDisable = jest.fn(async (_userId: string) => undefined);
const mockEnable = jest.fn(async (_userId: string) => "registered");
let mockStatus = "registered";
jest.mock("@/lib/notifications/register", () => ({
  pushDevice: {
    subscribe: () => () => undefined,
    status: () => mockStatus,
    disable: (userId: string) => mockDisable(userId),
    enable: (userId: string) => mockEnable(userId),
  },
}));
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
    getNotificationPreferences: jest.fn(),
    updateNotificationPreferences: jest.fn(),
    listMyNotifications: jest.fn(async () => ({ data: [], nextCursor: null })),
    markMyNotificationRead: jest.fn(),
    followMatch: jest.fn(async () => ({})),
  },
}));

const original: NotificationPreferences = {
  goal: true,
  redCard: true,
  halftimeFulltime: true,
  kickoffReminder: true,
  lineup: false,
  substitution: false,
  yellowCard: false,
  aiContext: false,
  newsBreaking: false,
  trendingNews: false,
  allowLiveDuringQuietHours: false,
  quietHoursEnabled: true,
  timezone: "Asia/Bangkok",
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
};
const read = jest.mocked(goalApi.getNotificationPreferences);
const save = jest.mocked(goalApi.updateNotificationPreferences);
function Target() {
  const { fixtureId, tab, language, analysisId, articleId } = useLocalSearchParams();
  return (
    <Pressable onPress={() => router.back()}>
      <Text>
        {fixtureId ? [fixtureId, tab, language, analysisId].join("/") : (articleId ?? "NEWS FEED")}
      </Text>
    </Pressable>
  );
}
const historyItem = {
  id: "0198b135-d9d0-7000-8000-000000000005",
  title: "New notification",
  body: "Latest news",
  category: "breaking_news",
  fixtureId: null,
  createdAt: "2026-12-31T12:00:00Z",
  status: "sent",
  readAt: null,
} as const;
const older = {
  ...historyItem,
  id: "0198b135-d9d0-7000-8000-000000000004",
  title: "Old notification",
  category: "ai_context",
  fixtureId: 42,
  analysisId: "0198b135-d9d0-7000-8000-000000000002",
  language: "en",
  createdAt: "2026-12-30T12:00:00Z",
} as const;
const routes = {
  news: Target,
  "match/[fixtureId]": Target,
  _layout: () => <Stack screenOptions={{ headerShown: false, animation: "none" }} />,
  index: CommunityScreen,
  explore: () => (
    <Pressable onPress={() => router.back()}>
      <Text>Back</Text>
    </Pressable>
  ),
};

describe("CommunityScreen", () => {
  it("preserves English when opening a favorite team", async () => {
    jest.mocked(goalApi.listMyFavorites).mockResolvedValueOnce({
      data: [
        {
          entityId: 19,
          entityType: "team",
          name: "Team A",
          imageUrl: null,
          createdAt: "2026-12-31T10:00:00Z",
        },
      ],
    });
    function Team() {
      const { teamId, language } = useLocalSearchParams();
      return (
        <Text>
          {teamId}/{language}
        </Text>
      );
    }
    const screen = await renderRouter(
      { ...routes, "team/[teamId]": Team },
      { initialUrl: "/?language=en" },
    );
    await fireEvent.press(await screen.findByText("Team A"));
    expect(screen.getByText("19/en")).toBeTruthy();
  });
  it("updates the visible inbox on a push without reloading preferences", async () => {
    const list = jest.mocked(goalApi.listMyNotifications);
    list
      .mockResolvedValueOnce({ data: [older], nextCursor: null })
      .mockResolvedValueOnce({ data: [historyItem, older], nextCursor: null });
    const screen = await renderRouter(routes);
    expect(screen.getByText(older.title)).toBeTruthy();
    const reads = jest.mocked(goalApi.getNotificationPreferences).mock.calls.length;
    await act(async () => {
      mockReceive?.();
    });
    expect(screen.getByText(historyItem.title)).toBeTruthy();
    expect(screen.getAllByText(older.title)).toHaveLength(1);
    expect(goalApi.getNotificationPreferences).toHaveBeenCalledTimes(reads);
    await screen.unmount();
    expect(mockReceive).toBeUndefined();
  });
  it("keeps paged history, its cursor and confirmed reads after opening an AI link and going back", async () => {
    const list = jest.mocked(goalApi.listMyNotifications);
    const first = { data: [historyItem], nextCursor: "A" };
    list
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ data: [historyItem, older], nextCursor: "B" })
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ data: [older], nextCursor: null });
    jest
      .mocked(goalApi.markMyNotificationRead)
      .mockResolvedValueOnce({ id: older.id, readAt: "2026-12-31T15:00:00Z" });
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText("โหลดประวัติเพิ่มเติม"));
    expect(screen.getAllByText(historyItem.title)).toHaveLength(1);
    await fireEvent.press(screen.getByText(/ดูบทวิเคราะห์/));
    await fireEvent.press(screen.getByText("42/ai/en/" + older.analysisId));
    expect(screen.getByText(older.title)).toBeTruthy();
    expect(screen.getByText("อ่านแล้ว")).toBeTruthy();
    await fireEvent.press(screen.getByText("โหลดประวัติเพิ่มเติม"));
    expect(list.mock.lastCall?.[0]).toMatchObject({ cursor: "B" });
    expect(screen.getAllByText(older.title)).toHaveLength(1);
    expect(screen.getByText("อ่านแล้ว")).toBeTruthy();
    expect(screen.queryByText("โหลดประวัติเพิ่มเติม")).toBeNull();
  });
  it("can load the gap after a full page of new items arrives while browsing elsewhere", async () => {
    const list = jest.mocked(goalApi.listMyNotifications);
    const fresh = {
      ...historyItem,
      title: "Just arrived",
      id: "0198b135-d9d0-7000-8000-000000000006",
      createdAt: "2026-12-31T18:00:00Z",
    };
    const gap = {
      ...historyItem,
      title: "Missed while away",
      id: "0198b135-d9d0-7000-8000-000000000007",
      createdAt: "2026-12-31T16:00:00Z",
    };
    list
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: "A" })
      .mockResolvedValueOnce({ data: [older], nextCursor: null })
      .mockResolvedValueOnce({ data: [fresh], nextCursor: "gap" })
      .mockResolvedValueOnce({ data: [gap, historyItem, older], nextCursor: null });
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText("โหลดประวัติเพิ่มเติม"));
    await fireEvent.press(screen.getByText("ไปที่ EXPLORE"));
    await fireEvent.press(screen.getByText("Back"));
    expect(screen.getByText(fresh.title)).toBeTruthy();
    expect(screen.getByText(older.title)).toBeTruthy();
    await fireEvent.press(screen.getByText("โหลดประวัติเพิ่มเติม"));
    expect(list.mock.lastCall?.[0]).toMatchObject({ cursor: "gap" });
    expect(screen.getByText(gap.title)).toBeTruthy();
    expect(screen.getAllByText(older.title)).toHaveLength(1);
  });
  it("opens legacy news in the feed even if there is no article ID", async () => {
    jest
      .mocked(goalApi.listMyNotifications)
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: null });
    jest
      .mocked(goalApi.markMyNotificationRead)
      .mockResolvedValueOnce({ id: historyItem.id, readAt: "2026-12-31T13:00:00Z" });
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText(/อ่านข่าว/));
    expect(screen.getByText("NEWS FEED")).toBeTruthy();
  });
  it("persists an inbox read and replaces the action with a read label", async () => {
    const id = "0198b135-d9d0-7000-8000-000000000003";
    jest.mocked(goalApi.listMyNotifications).mockResolvedValueOnce({
      data: [
        {
          id,
          title: "ผลการแข่งขัน",
          body: "2–1",
          category: "fulltime",
          fixtureId: 42,
          createdAt: "2026-12-31T09:00:00Z",
          status: "sent",
          readAt: null,
        },
      ],
      nextCursor: null,
    });
    jest
      .mocked(goalApi.markMyNotificationRead)
      .mockResolvedValueOnce({ id, readAt: "2026-12-31T10:00:00Z" });
    const screen = await renderRouter(routes);
    await fireEvent.press(await screen.findByText("ทำเครื่องหมายว่าอ่านแล้ว"));
    expect(goalApi.markMyNotificationRead).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(await screen.findByText("อ่านแล้ว")).toBeTruthy();
    expect(screen.queryByText("ทำเครื่องหมายว่าอ่านแล้ว")).toBeNull();
  });
  beforeEach(() => {
    mockStatus = "registered";
    jest
      .mocked(goalApi.listMyNotifications)
      .mockReset()
      .mockResolvedValue({ data: [], nextCursor: null });
    jest.mocked(goalApi.markMyNotificationRead).mockReset();
    read.mockReset().mockResolvedValue(original);
    save.mockReset().mockResolvedValue({ ...original, goal: false });
    jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  it("disables only this account on this device even when preferences did not load", async () => {
    read.mockRejectedValueOnce(new Error("unavailable"));
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText("ปิดการแจ้งเตือนบนอุปกรณ์นี้"));
    expect(mockDisable).toHaveBeenCalledWith("member");
    expect(save).not.toHaveBeenCalled();
  });
  it("requires an intentional action to re-enable device notifications", async () => {
    mockStatus = "disabled";
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText("เปิดการแจ้งเตือนบนอุปกรณ์นี้"));
    expect(mockEnable).toHaveBeenCalledWith("member");
    expect(save).not.toHaveBeenCalled();
  });
  it("explains an unsupported runtime without offering a broken permission button", async () => {
    mockStatus = "unsupported";
    const screen = await renderRouter(routes);
    expect(screen.getByText(/ไม่รองรับ.*การแจ้งเตือน/)).toBeTruthy();
    expect(screen.queryByText("เปิดการแจ้งเตือนบนอุปกรณ์นี้")).toBeNull();
    expect(screen.queryByText("เปิดแล้วสำหรับบัญชีนี้")).toBeNull();
  });
  it("offers a retry instead of claiming a failed removal succeeded", async () => {
    mockStatus = "removal-failed";
    const screen = await renderRouter(routes);
    expect(screen.getByText(/ยังปิดการแจ้งเตือนไม่สำเร็จ/)).toBeTruthy();
    await fireEvent.press(screen.getByText("ลองปิดอีกครั้ง"));
    expect(mockDisable).toHaveBeenCalledWith("member");
  });
  it("skips unchanged or reverted edits, trims the timezone and sends only modified fields including false", async () => {
    const screen = await renderRouter(routes);
    const submit = () => fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    await submit();
    expect(save).not.toHaveBeenCalled();
    await fireEvent(screen.getByLabelText("ประตู"), "valueChange", false);
    await fireEvent(screen.getByLabelText("ประตู"), "valueChange", true);
    await fireEvent.changeText(screen.getByLabelText(/เขตเวลา/), " Asia/Bangkok ");
    await submit();
    expect(save).not.toHaveBeenCalled();
    await fireEvent(screen.getByLabelText("ประตู"), "valueChange", false);
    await fireEvent.changeText(screen.getByLabelText(/เขตเวลา/), " Asia/Tokyo ");
    save.mockResolvedValueOnce({
      ...original,
      goal: false,
      redCard: false,
      timezone: "Asia/Tokyo",
    });
    await submit();
    expect(save).toHaveBeenCalledWith({ goal: false, timezone: "Asia/Tokyo" });
    expect(screen.getByLabelText("ใบแดง").props.value).toBe(false);
    expect(screen.getByLabelText(/เขตเวลา/).props.value).toBe("Asia/Tokyo");
    await submit();
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("keeps unsaved edits and refreshes untouched preferences after returning from another screen", async () => {
    const screen = await renderRouter(routes);
    await fireEvent(screen.getByLabelText("ประตู"), "valueChange", false);
    await fireEvent.changeText(screen.getByLabelText(/เขตเวลา/), " Asia/Bangkok ");
    await fireEvent.press(screen.getByText("ไปที่ EXPLORE"));
    read.mockResolvedValueOnce({ ...original, redCard: false, timezone: "Asia/Tokyo" });
    await fireEvent.press(screen.getByText("Back"));
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("ใบแดง").props.value).toBe(false);
    expect(screen.getByLabelText("ประตู").props.value).toBe(false);
    expect(screen.getByLabelText(/เขตเวลา/).props.value).toBe("Asia/Tokyo");
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    expect(save).toHaveBeenCalledWith({ goal: false });
  });
  it("keeps the draft after failed save and failed refresh, and does not overwrite it on partial dashboard retry", async () => {
    const screen = await renderRouter(routes);
    await fireEvent(screen.getByLabelText("ช่วงงดรบกวน"), "valueChange", false);
    save.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    expect(Alert.alert).toHaveBeenCalledWith("บันทึกไม่ได้", expect.any(String));
    read.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText(/โหลดรายการโปรดไม่ได้/));
    expect(screen.getByLabelText("ช่วงงดรบกวน").props.value).toBe(false);
    read.mockResolvedValueOnce({ ...original, goal: false });
    await fireEvent.press(screen.getByText(/โหลดรายการโปรด.*การตั้งค่า/));
    expect(screen.getByLabelText("ประตู").props.value).toBe(false);
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    expect(save.mock.calls.map(([patch]) => patch)).toEqual([
      { quietHoursEnabled: false },
      { quietHoursEnabled: false },
    ]);
  });
  it("ignores a reload that resolves after the server has confirmed the save", async () => {
    const screen = await renderRouter(routes);
    let resolve!: (value: NotificationPreferences) => void;
    const pending = new Promise<NotificationPreferences>((done) => {
      resolve = done;
    });
    read.mockReturnValueOnce(pending);
    await fireEvent.press(screen.getByText(/โหลดรายการโปรดไม่ได้/));
    await fireEvent(screen.getByLabelText("ประตู"), "valueChange", false);
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    await act(async () => {
      resolve(original);
      await pending;
    });
    expect(screen.getByLabelText("ประตู").props.value).toBe(false);
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("preserves match settings and keeps follow controls available if favorites are unavailable", async () => {
    jest.mocked(goalApi.followMatch).mockResolvedValueOnce({
      active: true,
      fixtureId: 23,
      follow: {
        fixtureId: 23,
        notificationsEnabled: false,
        liveAlertsDuringQuietHours: true,
        createdAt: "2026-12-31T00:00:00Z",
        updatedAt: "2026-12-31T01:00:00Z",
      },
    });
    const screen = await renderRouter({ index: CommunityScreen });
    await waitFor(() => expect(screen.getByText(/โหลดรายการโปรดไม่ได้/)).toBeTruthy());
    expect(screen.queryByText("ยังไม่มีรายการโปรด")).toBeNull();
    expect(screen.getByText("United vs City")).toBeTruthy();
    await fireEvent(screen.getByLabelText("แจ้งผลสดช่วงงดรบกวน 23"), "valueChange", true);
    await waitFor(() =>
      expect(goalApi.followMatch).toHaveBeenCalledWith(23, {
        liveAlertsDuringQuietHours: true,
      }),
    );
    expect(screen.getByLabelText("แจ้งเตือนแมตช์ 23").props.value).toBe(false);
    expect(screen.queryByLabelText("แจ้งผลสดช่วงงดรบกวน 23")).toBeNull();
  });
});
