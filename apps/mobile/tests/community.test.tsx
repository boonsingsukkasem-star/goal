import { colorTokens, semanticColors } from "@goal-app/design-tokens";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import type {
  NotificationPreferences,
  PersonalizedFeedResponse,
  MatchFollowsResponse,
} from "@goal-app/api-client";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Alert, Linking, Pressable, ScrollView, Text } from "react-native";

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
const mockGetSession = jest.fn(async () => ({
  data: { session: { user: { id: "member" }, access_token: "member-token" } },
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }),
}));
const ownerRequest = { headers: { authorization: "Bearer member-token" } };
let mockGuest = false;
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({
    session: mockGuest ? null : { user: { id: "member" }, access_token: "member-token" },
    loading: false,
  }),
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
            participants: [
              { location: "away", team: { name: "City" } },
              { location: "home", team: { name: "United" } },
            ],
          },
        },
      ],
    })),
    getPersonalizedFootballFeed: jest.fn(async () => ({ data: [] })),
    getNotificationPreferences: jest.fn(),
    updateNotificationPreferences: jest.fn(),
    listMyNotifications: jest.fn(async () => ({ data: [], nextCursor: null })),
    markMyNotificationRead: jest.fn(),
    unfollowMatch: jest.fn(),
    removeMyFavorite: jest.fn(),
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

const fixture: PersonalizedFeedResponse["data"][number]["fixture"] = {
  id: 23,
  league: { name: "Championship", id: 21, imageUrl: null },
  seasonId: 33,
  startsAt: "2026-12-31T17:00:00Z",
  name: "United vs City",
  isLive: false,
  homeScore: 0,
  awayScore: 1,
  state: { id: 2, code: "FT", name: "Finished" },
  participants: [
    {
      location: "away",
      winner: true,
      team: { id: 25, name: "City", imageUrl: null, founded: null, shortCode: null },
    },
    {
      location: "home",
      winner: false,
      team: { id: 24, name: "United", imageUrl: null, founded: null, shortCode: null },
    },
  ],
};
const stamp = "2026-12-31T20:00:00Z";
const follow = {
  fixtureId: 23,
  notificationsEnabled: true,
  liveAlertsDuringQuietHours: false,
  createdAt: stamp,
  updatedAt: stamp,
};
const team = {
  entityId: 24,
  entityType: "team" as const,
  name: "United",
  imageUrl: null,
  createdAt: stamp,
};
const feed = jest.mocked(goalApi.getPersonalizedFootballFeed);
const follows = jest.mocked(goalApi.listMyMatchFollows);
const favorites = jest.mocked(goalApi.listMyFavorites);
describe("CommunityScreen", () => {
  it("uses the web switch colors for preferences and both match controls", async () => {
    follows.mockResolvedValueOnce({ data: [{ ...follow, fixture }] });
    const screen = await renderRouter(routes);
    for (const label of ["ประตู", "ช่วงงดรบกวน", "แจ้งเตือนแมตช์ 23", "แจ้งผลสดช่วงงดรบกวน 23"]) {
      const control = screen.getByLabelText(label);
      expect(control).toHaveStyle({ backgroundColor: semanticColors.surfaceElevated });
      expect(control.props).toMatchObject({
        onTintColor: semanticColors.primary,
        tintColor: semanticColors.surfaceElevated,
        thumbTintColor: colorTokens.neutral[0],
      });
    }
  });
  it("pins all five sections and refuses to refresh them for a different session", async () => {
    follows.mockClear();
    favorites.mockResolvedValueOnce({ data: [team] });
    const screen = await renderRouter(routes);
    const list = jest.mocked(goalApi.listMyNotifications);
    for (const endpoint of [favorites, feed, follows, read, list])
      expect(endpoint.mock.lastCall?.at(-1)).toMatchObject({
        ...ownerRequest,
        signal: expect.anything(),
      });
    try {
      mockGetSession.mockResolvedValue({
        data: { session: { user: { id: "other" }, access_token: "other-token" } },
      });
      await act(async () => {
        mockReceive?.();
      });
      for (const endpoint of [feed, follows, list]) expect(endpoint).toHaveBeenCalledTimes(1);
      mockGetSession.mockResolvedValue({
        data: { session: { user: { id: "member" }, access_token: "renewed" } },
      });
      await act(async () => {
        mockReceive?.();
      });
      for (const endpoint of [feed, follows, list])
        expect(endpoint.mock.lastCall?.at(-1)).toMatchObject({
          headers: { authorization: "Bearer renewed" },
        });
    } finally {
      mockGetSession.mockResolvedValue({
        data: { session: { user: { id: "member" }, access_token: "member-token" } },
      });
      await screen.unmount();
    }
  });
  it("keeps the confirmed unfollow and any other matching reason when refresh fails", async () => {
    follows
      .mockResolvedValueOnce({ data: [{ ...follow, fixture }] })
      .mockRejectedValueOnce(new Error("offline"));
    feed
      .mockResolvedValueOnce({
        data: [
          { fixture, reasons: ["favorite_team", "followed_match"] },
          { fixture: { ...fixture, id: 29 }, reasons: ["followed_match"] },
        ],
        generatedAt: stamp,
      })
      .mockRejectedValueOnce(new Error("offline"));
    jest
      .mocked(goalApi.unfollowMatch)
      .mockResolvedValueOnce({ active: false, fixtureId: 23, follow: null });
    const screen = await renderRouter(routes);
    expect(screen.getAllByText("United vs City")).toHaveLength(3);
    expect(screen.getByText("ทีมโปรด · แมตช์ที่ติดตาม")).toBeTruthy();
    await fireEvent.press(screen.getByText("เลิกติดตาม"));
    expect(goalApi.unfollowMatch).toHaveBeenCalledWith(23, ownerRequest);
    expect(screen.queryByLabelText("แจ้งเตือนแมตช์ 23")).toBeNull();
    expect(screen.getByText("ทีมโปรด")).toBeTruthy();
    expect(screen.getAllByText("แมตช์ที่ติดตาม")).toHaveLength(2);
    expect(screen.getByText(/โหลด.*แมตช์ที่ติดตาม.*ฟีด/)).toBeTruthy();
  });
  it("keeps a fixture until both qualifying favorite players are removed even if the feed is offline", async () => {
    const a = { ...team, entityType: "player" as const, entityId: 52, name: "A. Smith" };
    const b = { ...a, entityId: 56, name: "B. Jones" };
    favorites
      .mockResolvedValueOnce({ data: [a, b] })
      .mockResolvedValueOnce({ data: [b] })
      .mockResolvedValueOnce({ data: [] });
    const entry = { fixture, reasons: ["favorite_player" as const], favoritePlayerIds: [52, 56] };
    feed
      .mockResolvedValueOnce({ data: [entry], generatedAt: stamp })
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    jest
      .mocked(goalApi.removeMyFavorite)
      .mockResolvedValueOnce({ ...a, active: false })
      .mockResolvedValueOnce({ ...b, active: false });
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByLabelText("ลบ A. Smith จากรายการโปรด"));
    expect(screen.getByText("นักเตะโปรด")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("ลบ B. Jones จากรายการโปรด"));
    expect(screen.queryByText("นักเตะโปรด")).toBeNull();
  });
  it("keeps a favorite on a failed remove and clears it when only the refresh fails", async () => {
    favorites.mockResolvedValueOnce({ data: [team] });
    feed
      .mockResolvedValueOnce({
        data: [
          { fixture, reasons: ["favorite_team"] },
          { fixture: { ...fixture, id: 98 }, reasons: ["followed_match"] },
        ],
        generatedAt: stamp,
      })
      .mockRejectedValueOnce(new Error("offline"));
    jest
      .mocked(goalApi.removeMyFavorite)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ active: false, entityId: 24, entityType: "team" });
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByLabelText("ลบ United จากรายการโปรด"));
    expect(screen.getByText("United")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("ลบ United จากรายการโปรด"));
    expect(screen.queryByText("United")).toBeNull();
    expect(screen.queryByText("ทีมโปรด")).toBeNull();
    expect(screen.getAllByText("แมตช์ที่ติดตาม")).toHaveLength(2);
    expect(screen.getByText(/โหลดรายการโปรด.*ฟีด/)).toBeTruthy();
  });
  it("prevents a late dashboard response from re-enabling a muted follow", async () => {
    const screen = await renderRouter(routes);
    let finish!: (r: MatchFollowsResponse) => void;
    follows.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await fireEvent.press(screen.getByText(/โหลดรายการโปรดไม่ได้/));
    jest.mocked(goalApi.followMatch).mockResolvedValueOnce({
      active: true,
      fixtureId: 23,
      follow: { ...follow, notificationsEnabled: false },
    });
    await fireEvent(screen.getByLabelText("แจ้งเตือนแมตช์ 23"), "valueChange", false);
    await act(async () => finish({ data: [{ ...follow, fixture }] }));
    expect(screen.getByLabelText("แจ้งเตือนแมตช์ 23").props.value).toBe(false);
  });
  it("shows the match result in follows and distinguishes a saved score from a final in the feed", async () => {
    follows.mockResolvedValueOnce({ data: [{ ...follow, fixture }] });
    feed.mockResolvedValueOnce({
      data: [
        {
          fixture: {
            ...fixture,
            id: 24,
            homeScore: 0,
            awayScore: 0,
            state: { ...fixture.state, code: null },
            scoreObservedAt: "2026-12-31T17:39:00Z",
          },
          reasons: ["favorite_team"],
        },
      ],
      generatedAt: stamp,
    });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(await screen.findByText(/Full-time.*1 Jan 2027.*00:00/)).toBeTruthy();
    expect(screen.getByText(/Saved score.*00:39/)).toBeTruthy();
    expect(screen.getByText("0 : 0").props.className).toContain("text-muted");
    expect(screen.getByText("0 : 1").props.className).toContain("text-foreground");
    expect(screen.queryByText(/LIVE ·/)).toBeNull();
  });

  it("keeps English controls, delivery status and lineup destination in the inbox", async () => {
    mockStatus = "delivery-unavailable";
    feed.mockResolvedValueOnce({
      data: [{ fixture, reasons: ["favorite_league", "favorite_player"] }],
      generatedAt: stamp,
    });
    jest.mocked(goalApi.listMyNotifications).mockResolvedValueOnce({
      data: [{ ...historyItem, category: "lineup", fixtureId: 23, readAt: stamp }],
      nextCursor: null,
    });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText("Favorite league · Favorite player")).toBeTruthy();
    expect(screen.getByText(/server cannot send push notifications/)).toBeTruthy();
    expect(screen.getByText(/Sent to notification service/)).toBeTruthy();
    await fireEvent(screen.getByLabelText("Goals"), "valueChange", false);
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    expect(save).toHaveBeenCalledWith({ goal: false }, ownerRequest);
    await fireEvent.press(screen.getByText("View lineups →"));
    expect(screen.getByText("23/lineups/en/")).toBeTruthy();
  });
  it("refuses a preference save after a different account signs in", async () => {
    const screen = await renderRouter(routes);
    await fireEvent(screen.getByLabelText("ประตู"), "valueChange", false);
    mockGetSession.mockResolvedValueOnce({
      data: { session: { user: { id: "other" }, access_token: "other-token" } },
    });
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
    expect(save).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith("บัญชีที่ใช้งานเปลี่ยนไป", expect.any(String));
  });
  it("allows correction of invalid times even after quiet hours are turned off", async () => {
    const screen = await renderRouter(routes);
    expect(screen.getByText("ช่วงงดรบกวน")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/เริ่มงดรบกวน/), "99:00");
    await fireEvent(screen.getByLabelText("ช่วงงดรบกวน"), "valueChange", false);
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
    expect(save).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText(/เริ่มงดรบกวน/), "22:00");
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
    expect(save).toHaveBeenCalledWith({ quietHoursEnabled: false }, ownerRequest);
  });
  it("distinguishes same-name leagues and removes only the unavailable profile", async () => {
    const entries = ["England", "Wales"].map((country, i) => ({
      ...team,
      entityType: "league" as const,
      entityId: i + 1,
      name: "Premier League",
      country,
    }));
    favorites
      .mockResolvedValueOnce({ data: [...entries, { ...team, unavailable: true }] })
      .mockResolvedValueOnce({ data: entries });
    jest
      .mocked(goalApi.removeMyFavorite)
      .mockResolvedValueOnce({ active: false, entityId: 24, entityType: "team" });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText("Premier League · England")).toBeTruthy();
    expect(screen.getByText("Premier League · Wales")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/Remove .*#24.*unavailable/i));
    expect(goalApi.removeMyFavorite).toHaveBeenCalledWith("team", 24, ownerRequest);
    expect(screen.queryByText(/#24/)).toBeNull();
    expect(screen.getByText("Premier League · Wales")).toBeTruthy();
  });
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
  it("refreshes visible feed scores after a push without reloading the preference form", async () => {
    jest
      .mocked(goalApi.listMyNotifications)
      .mockResolvedValueOnce({ data: [], nextCursor: null })
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: null })
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: null });
    const live = {
      ...fixture,
      isLive: true,
      state: { ...fixture.state, code: "2H" },
      awayScore: 0,
    };
    feed
      .mockResolvedValueOnce({
        data: [{ fixture: live, reasons: ["favorite_team"] }],
        generatedAt: stamp,
      })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        data: [{ fixture, reasons: ["favorite_team"] }],
        generatedAt: stamp,
      });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText(/LIVE · Second half/)).toBeTruthy();
    expect(screen.getByText("0 : 0").props.className).toContain("text-primary");
    const initial = read.mock.calls.length;
    await act(async () => {
      mockReceive?.();
    });
    expect(screen.queryByText(/LIVE · Second half/)).toBeNull();
    expect(screen.getByText("Saved score")).toBeTruthy();
    expect(screen.getByText("0 : 0").props.className).toContain("text-muted");
    await act(async () => {
      mockReceive?.();
    });
    expect(screen.getByText(/Full-time/)).toBeTruthy();
    expect(screen.getByText(historyItem.title)).toBeTruthy();
    expect(screen.getByText("0 : 1").props.className).toContain("text-foreground");
    expect(read).toHaveBeenCalledTimes(initial);
    await screen.unmount();
  });
  it("keeps the newer inbox if the initial response arrives after a refresh", async () => {
    let finish!: (x: { data: (typeof older)[]; nextCursor: null }) => void;
    jest
      .mocked(goalApi.listMyNotifications)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: null });
    const screen = await renderRouter(routes);
    expect(screen.queryByText("ยังไม่มีการแจ้งเตือน")).toBeNull();
    await act(async () => {
      mockReceive?.();
    });
    expect(screen.getByText(historyItem.title)).toBeTruthy();
    await act(async () => finish({ data: [older], nextCursor: null }));
    expect(screen.getByText(historyItem.title)).toBeTruthy();
    expect(screen.queryByText(older.title)).toBeNull();
    await screen.unmount();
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
  it.each(["inbox", "follows", "unknown"])(
    "keeps a guest's supported Community section on the way to sign in (%s)",
    async (section) => {
      mockGuest = true;
      try {
        const screen = await renderRouter(
          {
            ...routes,
            auth: function SignIn() {
              const p = useLocalSearchParams();
              return <Text>{[p.next, p.language, p.section].join("/")}</Text>;
            },
          },
          { initialUrl: "/?language=en&section=" + section },
        );
        expect(
          await screen.findByText("community/en/" + (section === "unknown" ? "" : section)),
        ).toBeTruthy();
        await screen.unmount();
      } finally {
        mockGuest = false;
      }
    },
  );
  it("shows the unread total across pages and clears it after reading the last older item", async () => {
    const readAt = "2026-12-31T14:00:00Z";
    jest
      .mocked(goalApi.listMyNotifications)
      .mockResolvedValueOnce({
        data: [{ ...historyItem, readAt }],
        nextCursor: "more",
        unreadCount: 1,
      })
      .mockResolvedValueOnce({ data: [older], nextCursor: null });
    jest.mocked(goalApi.markMyNotificationRead).mockResolvedValueOnce({ id: older.id, readAt });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText("Unread 1")).toBeTruthy();
    await fireEvent.press(screen.getByText("Load more notifications"));
    expect(jest.mocked(goalApi.listMyNotifications).mock.lastCall?.[1]).toMatchObject(ownerRequest);
    expect(screen.getByText("Unread 1")).toBeTruthy();
    await fireEvent.press(screen.getByText("Mark as read"));
    expect(screen.queryByText(/Unread/)).toBeNull();
  });
  it("clears withdrawn items and unread status when the confirmed inbox becomes empty", async () => {
    const list = jest.mocked(goalApi.listMyNotifications);
    list
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: "old" })
      .mockResolvedValueOnce({ data: [], nextCursor: null });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText(historyItem.title)).toBeTruthy();
    expect(screen.getByText("Unread")).toBeTruthy();
    await act(async () => {
      mockReceive?.();
    });
    expect(screen.queryByText(historyItem.title)).toBeNull();
    expect(screen.queryByText("Unread")).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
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
  it.each([
    ["inbox", "Notification history"],
    ["follows", "Followed matches"],
  ])("jumps to %s only on initial layout", async (section, title) => {
    const screen = await renderRouter(routes, { initialUrl: "/?language=en&section=" + section });
    const scroll = jest.spyOn(ScrollView.prototype, "scrollTo").mockImplementation(() => {});
    await fireEvent(screen.getByText(title), "layout", { nativeEvent: { layout: { y: 640 } } });
    expect(scroll).toHaveBeenCalledWith({ y: 640, animated: false });
    scroll.mockClear();
    await fireEvent(screen.getByText(title), "layout", { nativeEvent: { layout: { y: 720 } } });
    expect(scroll).not.toHaveBeenCalled();
  });
  it("keeps the inbox and alerts usable without any push configuration", async () => {
    mockStatus = "inbox-only";
    jest.mocked(goalApi.listMyNotifications).mockResolvedValueOnce({
      data: [{ ...historyItem, status: "suppressed" }],
      nextCursor: "older",
    });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    const scroll = jest.spyOn(ScrollView.prototype, "scrollTo").mockImplementation(() => {});
    await fireEvent(screen.getByText("Notification history"), "layout", {
      nativeEvent: { layout: { y: 680 } },
    });
    await fireEvent.press(screen.getByText("Open inbox"));
    expect(scroll).toHaveBeenCalledWith({ y: 680, animated: true });
    expect(screen.getByText("Unread")).toBeTruthy();
    expect(screen.getByText(/In-app only/)).toBeTruthy();
    expect(screen.getByText(/Alerts appear in your inbox/)).toBeTruthy();
    expect(screen.queryByText(/Turn on notifications on this device/)).toBeNull();
    expect(screen.getByLabelText("Goals")).toBeTruthy();
    expect(mockEnable).not.toHaveBeenCalled();
  });
  it("shows the inbox and settings independently and aborts an unresolved feed on departure", async () => {
    feed.mockReturnValueOnce(new Promise(() => {}));
    jest
      .mocked(goalApi.listMyNotifications)
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: null });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    expect(screen.getByText(historyItem.title)).toBeTruthy();
    expect(screen.queryByText(/Add favorites or follow/)).toBeNull();
    await fireEvent(screen.getByLabelText("Goals"), "valueChange", false);
    await fireEvent.press(screen.getByText("SAVE PREFERENCES"));
    expect(save).toHaveBeenCalledWith({ goal: false }, ownerRequest);
    const signal = feed.mock.lastCall?.[1]?.signal;
    await screen.unmount();
    expect(signal?.aborted).toBe(true);
  });
  it("retries a failed inbox from the notification history section", async () => {
    jest
      .mocked(goalApi.listMyNotifications)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: [historyItem], nextCursor: null });
    const screen = await renderRouter(routes, { initialUrl: "/?language=en" });
    const before = read.mock.calls.length;
    await fireEvent.press(await screen.findByText("Could not load inbox. Try again"));
    expect(read).toHaveBeenCalledTimes(before);
    expect(await screen.findByText(historyItem.title)).toBeTruthy();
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
    expect(screen.getByText("เปิดกล่องแจ้งเตือน")).toBeTruthy();
    expect(screen.getByText("ยังไม่ได้อ่าน")).toBeTruthy();
    await fireEvent.press(await screen.findByText("ทำเครื่องหมายว่าอ่านแล้ว"));
    expect(goalApi.markMyNotificationRead).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(await screen.findByText("อ่านแล้ว")).toBeTruthy();
    expect(screen.queryByText("ยังไม่ได้อ่าน")).toBeNull();
    expect(screen.queryByText("ทำเครื่องหมายว่าอ่านแล้ว")).toBeNull();
  });
  beforeEach(() => {
    favorites.mockReset().mockRejectedValue(new Error("offline"));
    feed.mockReset().mockResolvedValue({ data: [], generatedAt: stamp });
    jest.mocked(goalApi.removeMyFavorite).mockReset();
    mockEnable.mockClear();
    mockDisable.mockClear();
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
  it("offers the first permission prompt without telling the user they blocked it", async () => {
    mockStatus = "not-requested";
    const screen = await renderRouter(routes);
    expect(screen.getByText(/เปิดการแจ้งเตือนเพื่อรับ/)).toBeTruthy();
    expect(screen.queryByText(/ยังไม่ได้อนุญาต/)).toBeNull();
    await fireEvent.press(screen.getByText("เปิดการแจ้งเตือนบนอุปกรณ์นี้"));
    expect(mockEnable).toHaveBeenCalledWith("member");
  });
  it("opens system settings for a blocked match channel without requesting another token", async () => {
    mockStatus = "channel-blocked";
    const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    const screen = await renderRouter(routes);
    expect(screen.getByText(/ช่องแจ้งเตือนการแข่งขัน/)).toBeTruthy();
    await fireEvent.press(screen.getByText("เปิดการตั้งค่า"));
    expect(settings).toHaveBeenCalledTimes(1);
    expect(mockEnable).not.toHaveBeenCalled();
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
    const submit = () => fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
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
    expect(save).toHaveBeenCalledWith({ goal: false, timezone: "Asia/Tokyo" }, ownerRequest);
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
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
    expect(save).toHaveBeenCalledWith({ goal: false }, ownerRequest);
  });
  it("keeps the draft after failed save and failed refresh, and does not overwrite it on partial dashboard retry", async () => {
    const screen = await renderRouter(routes);
    await fireEvent(screen.getByLabelText("ช่วงงดรบกวน"), "valueChange", false);
    save.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
    expect(Alert.alert).toHaveBeenCalledWith("บันทึกไม่ได้", expect.any(String));
    read.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText(/โหลดรายการโปรดไม่ได้/));
    expect(screen.getByLabelText("ช่วงงดรบกวน").props.value).toBe(false);
    read.mockResolvedValueOnce({ ...original, goal: false });
    await fireEvent.press(screen.getByText(/โหลดรายการโปรด.*การตั้งค่า/));
    expect(screen.getByLabelText("ประตู").props.value).toBe(false);
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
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
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
    await act(async () => {
      resolve(original);
      await pending;
    });
    expect(screen.getByLabelText("ประตู").props.value).toBe(false);
    await fireEvent.press(screen.getByText("บันทึกการตั้งค่า"));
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
      expect(goalApi.followMatch).toHaveBeenCalledWith(
        23,
        {
          liveAlertsDuringQuietHours: true,
        },
        ownerRequest,
      ),
    );
    expect(screen.getByLabelText("แจ้งเตือนแมตช์ 23").props.value).toBe(false);
    expect(screen.queryByLabelText("แจ้งผลสดช่วงงดรบกวน 23")).toBeNull();
  });
});
