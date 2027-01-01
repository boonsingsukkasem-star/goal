import { ApiRequestError } from "@goal-app/api-client";
import { Stack, router } from "expo-router";
import { it, expect, jest } from "@jest/globals";
import { act, fireEvent, renderRouter } from "expo-router/testing-library";
import { Pressable, Text } from "react-native";
import { useState } from "react";
import { FavoriteButton } from "@/components/favorite-button";
import { goalApi } from "@/lib/api";

let mockSession = { user: { id: "a" } };
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { ...mockSession, access_token: "member-token" } },
      }),
    },
  }),
}));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ loading: false, session: mockSession }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: {
    listMyFavorites: jest.fn(async () => ({ data: [] })),
    addMyFavorite: jest.fn(),
    removeMyFavorite: jest.fn(),
  },
}));
function Profile() {
  const [account, setAccount] = useState("a");
  return (
    <>
      <Pressable
        onPress={() => {
          mockSession = { user: { id: "b" } };
          setAccount("b");
        }}
      >
        <Text>Switch {account}</Text>
      </Pressable>
      <FavoriteButton en entityId={19} entityType="team" />
    </>
  );
}
it("isolates a pending favorites mutation when another member signs in", async () => {
  let finish!: () => void;
  jest.mocked(goalApi.addMyFavorite).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ entityType: "team", entityId: 19, active: true });
      }),
  );
  const screen = await renderRouter({ index: Profile });
  await fireEvent.press(await screen.findByText("☆ Add to favorites"));
  expect(screen.getByText("Saving…")).toBeTruthy();
  await fireEvent.press(screen.getByText("Switch a"));
  await act(async () => finish());
  expect(screen.getByText("☆ Add to favorites")).toBeTruthy();
  expect(goalApi.listMyFavorites).toHaveBeenCalledTimes(2);
  const current = jest.mocked(goalApi.listMyFavorites).mock.lastCall;
  expect(current?.[0]).toMatchObject({
    headers: { authorization: "Bearer member-token" },
    signal: expect.anything(),
  });
});

it("ignores a stale refocus read while saving and uses the confirmed server status", async () => {
  let finish!: () => void;

  const list = jest.mocked(goalApi.listMyFavorites);
  list.mockClear();
  jest.mocked(goalApi.addMyFavorite).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ entityType: "team", entityId: 19, active: true });
      }),
  );
  jest
    .mocked(goalApi.removeMyFavorite)
    .mockResolvedValueOnce({ entityType: "team", entityId: 19, active: false });
  const screen = await renderRouter(
    {
      _layout: () => <Stack screenOptions={{ animation: "none" }} />,
      index: Profile,
      explore: () => <Text>Other</Text>,
    },
    { initialUrl: "/" },
  );
  await fireEvent.press(await screen.findByText("☆ Add to favorites"));
  await act(async () => router.push("/explore"));
  await act(async () => router.back());
  await act(async () => finish());
  expect(list).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText("★ In favorites"));
  expect(goalApi.removeMyFavorite).toHaveBeenCalledWith("team", 19, {
    headers: { authorization: "Bearer member-token" },
  });
  expect(screen.getByText("☆ Add to favorites")).toBeTruthy();
});

it("offers a way to manage a full list without treating a transient rate limit as a full list", async () => {
  const add = jest.mocked(goalApi.addMyFavorite);
  add
    .mockRejectedValueOnce(new ApiRequestError("limit", 429, "FAVORITES_FULL"))
    .mockRejectedValueOnce(new ApiRequestError("slow down", 429, "RATE_LIMITED"));
  const screen = await renderRouter({ index: Profile });
  await fireEvent.press(await screen.findByText("☆ Add to favorites"));
  expect(screen.getByText(/100 favorites/)).toBeTruthy();
  expect(screen.getByText("Manage favorites")).toBeTruthy();
  await fireEvent.press(screen.getByText("☆ Add to favorites"));
  expect(screen.queryByText("Manage favorites")).toBeNull();
  expect(screen.getByText("Retry")).toBeTruthy();
});

it("aborts an unfinished favorites read when the account changes", async () => {
  mockSession = { user: { id: "a" } };
  const list = jest.mocked(goalApi.listMyFavorites);
  list.mockClear().mockImplementationOnce(() => new Promise(() => {}));
  const screen = await renderRouter({ index: Profile });
  const pending = list.mock.lastCall?.[0]?.signal;
  expect(pending?.aborted).toBe(false);
  await fireEvent.press(screen.getByText("Switch a"));
  expect(pending?.aborted).toBe(true);
  expect(await screen.findByText("☆ Add to favorites")).toBeTruthy();
});
