import { ApiRequestError } from "@goal-app/api-client";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, renderRouter } from "expo-router/testing-library";
import { AppState, Text } from "react-native";
import { useState } from "react";
import { Stack, useLocalSearchParams } from "expo-router";

import { NotificationLifecycle } from "@/lib/notifications/notification-lifecycle";

const notificationId = "0198b135-d9d0-7000-8000-000000000003";
const notification = (
  identifier: string,
  data: Record<string, unknown> = {
    notificationId,
    fixtureId: 42,
    category: "ai_context",
    language: "en",
  },
) => ({
  notification: {
    request: {
      identifier,
      content: { data },
    },
  },
});
let mockSession: { user: { id: string }; access_token?: string } | null;
let mockLoading = false;
let mockReceive: (response: ReturnType<typeof notification>) => void;
const mockClear = jest.fn(async () => undefined);
const mockRead = jest.fn<(id: string, options: RequestInit) => Promise<unknown>>();
let mockLast: ReturnType<typeof notification> | Promise<ReturnType<typeof notification>> | null;
jest.mock("expo-notifications", () => ({
  addNotificationResponseReceivedListener: (handler: typeof mockReceive) => {
    mockReceive = handler;
    return { remove: jest.fn() };
  },
  getLastNotificationResponseAsync: async () => mockLast,
  clearLastNotificationResponseAsync: () => {
    mockLast = null;
    return mockClear();
  },
}));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: mockSession, loading: mockLoading }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: { markMyNotificationRead: (id: string, options: RequestInit) => mockRead(id, options) },
}));

function Match() {
  const { fixtureId, tab, language } = useLocalSearchParams();
  return <Text>{[fixtureId, tab, language].join("/")}</Text>;
}
let triggerAuth: () => void;
function Layout() {
  const [, change] = useState(0);
  triggerAuth = () => change((value) => value + 1);
  return (
    <>
      <NotificationLifecycle />
      <Stack screenOptions={{ animation: "none", headerShown: false }} />
    </>
  );
}
const routes = {
  _layout: Layout,
  index: () => <Text>HOME</Text>,
  "match/[fixtureId]": Match,
  news: () => {
    const { articleId, tab, language } = useLocalSearchParams();
    return <Text>{[articleId, tab, language].join("/")}</Text>;
  },
  community: () => <Text>COMMUNITY</Text>,
};
async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

describe("owner-bound push tap retry", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockRead.mockReset().mockResolvedValue({});
    mockClear.mockClear();
    mockLoading = false;
    mockSession = { user: { id: "A" }, access_token: "token-A" };
    mockLast = notification("last");
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });
  it("opens localized trending news on cold start and a lineup from a live tap", async () => {
    const articleId = "0198b135-d9d0-7000-8000-000000000002";
    mockLast = notification("news", {
      notificationId,
      category: "trending_news",
      articleId,
      language: "en",
    });
    const screen = await renderRouter(routes);
    expect(screen.getByText(articleId + "/trending/en")).toBeTruthy();
    await act(async () =>
      mockReceive(
        notification("lineup", { notificationId: articleId, category: "lineup", fixtureId: 42 }),
      ),
    );
    expect(screen.getByText("42/lineups/")).toBeTruthy();
    expect(mockRead.mock.calls.map(([id]) => id)).toEqual([notificationId, articleId]);
  });
  it("never marks a notification with an unrelated fallback token when the session has no token", async () => {
    mockSession = { user: { id: "A" } };
    const screen = await renderRouter(routes);
    expect(screen.getByText("42/ai/en")).toBeTruthy();
    expect(mockRead).not.toHaveBeenCalled();
  });
  it("pins a pending read to the signed-in owner even if the API client's session changes", async () => {
    mockSession = { user: { id: "A" }, access_token: "test-member-A" };
    await renderRouter(routes);
    expect(mockRead).toHaveBeenCalledWith(
      notificationId,
      expect.objectContaining({
        headers: { Authorization: "Bearer test-member-A" },
      }),
    );
  });
  it("navigates immediately, retries an offline mark on foreground and deduplicates startup delivery", async () => {
    const app = jest.spyOn(AppState, "addEventListener");
    mockRead.mockRejectedValueOnce(new Error("offline"));
    const screen = await renderRouter(routes);
    expect(screen.getByText("42/ai/en")).toBeTruthy();
    await act(async () => mockReceive(notification("last")));
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockClear).toHaveBeenCalledTimes(1);
    await act(async () => {
      for (const [name, listener] of [...app.mock.calls]) if (name === "change") listener("active");
    });
    expect(mockRead).toHaveBeenCalledTimes(2);
    await advance(60_000);
    expect(mockRead).toHaveBeenCalledTimes(2);
  });
  it("retries transient errors on the current screen but drops missing notifications", async () => {
    mockRead
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new ApiRequestError("missing", 404));
    await renderRouter(routes);
    await advance(60_000);
    expect(mockRead).toHaveBeenCalledTimes(2);
  });
  it("waits for initial auth and only retries a 401 on session refresh for the same account", async () => {
    mockLoading = true;
    mockSession = null;
    mockRead.mockRejectedValueOnce(new ApiRequestError("expired", 401));
    const screen = await renderRouter(routes);
    expect(screen.getByText("HOME")).toBeTruthy();
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockClear).not.toHaveBeenCalled();
    mockSession = { user: { id: "A" }, access_token: "token-A" };
    mockLoading = false;
    await act(async () => triggerAuth());
    expect(screen.getByText("42/ai/en")).toBeTruthy();
    await advance(45_000);
    expect(mockRead).toHaveBeenCalledTimes(1);
    mockSession = { user: { id: "A" }, access_token: "token-A" };
    await act(async () => triggerAuth());
    expect(mockRead).toHaveBeenCalledTimes(2);
  });
  it("drops delayed retries and aborts the in-flight request on account change", async () => {
    mockRead.mockReturnValueOnce(new Promise(() => undefined));
    await renderRouter(routes);
    const signal = mockRead.mock.lastCall?.[1]?.signal;
    mockSession = { user: { id: "B" }, access_token: "token-B" };
    await act(async () => triggerAuth());
    expect(signal?.aborted).toBe(true);
    await advance(60_000);
    expect(mockRead).toHaveBeenCalledTimes(1);
  });
  it("does not let a late cold-launch response cross an account switch", async () => {
    let resolve!: (value: ReturnType<typeof notification>) => void;
    mockLast = new Promise<ReturnType<typeof notification>>((done) => {
      resolve = done;
    });
    const screen = await renderRouter(routes);
    mockSession = { user: { id: "B" }, access_token: "token-B" };
    await act(async () => triggerAuth());
    await act(async () => resolve(notification("older")));
    expect(screen.getByText("HOME")).toBeTruthy();
    expect(mockRead).not.toHaveBeenCalled();
  });
  it("bounds a stuck mark-read attempt and retries with the original owner only", async () => {
    mockRead.mockReturnValueOnce(new Promise(() => undefined));
    await renderRouter(routes);
    const signal = mockRead.mock.lastCall?.[1]?.signal;
    await advance(21_000);
    expect(signal?.aborted).toBe(true);
    expect(mockRead).toHaveBeenCalledTimes(2);
  });
  it("never submits signed-out taps for a future login", async () => {
    mockSession = null;
    const screen = await renderRouter(routes);
    expect(screen.getByText("42/ai/en")).toBeTruthy();
    await advance(60_000);
    expect(mockRead).not.toHaveBeenCalled();
  });
});
