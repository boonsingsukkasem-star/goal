import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { useLocalSearchParams } from "expo-router";
import { Text } from "react-native";

import { goalApi } from "@/lib/api";

import ExploreScreen from "../app/explore";

jest.mock("@/lib/api", () => ({
  goalApi: {
    exploreFootballCatalog: jest.fn(() =>
      Promise.resolve({
        data: [
          {
            entityType: "league",
            id: 8,
            imageUrl: null,
            name: "Premier League",
            shortCode: "EPL",
            type: "domestic",
          },
        ],
        generatedAt: "2026-08-17T00:00:00.000Z",
        query: null,
      }),
    ),
  },
}));

function Profile() {
  const { teamId, playerId, leagueId } = useLocalSearchParams();
  return <Text>Profile {teamId ?? playerId ?? leagueId}</Text>;
}
const routes = {
  explore: ExploreScreen,
  "player/[playerId]": Profile,
  "team/[teamId]": Profile,
  "league/[leagueId]": Profile,
};
const catalog = jest.mocked(goalApi.exploreFootballCatalog);
describe("ExploreScreen", () => {
  it("loads provider football entities through the generated client", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/explore" });
    await waitFor(() => expect(screen.getByText("Premier League")).toBeTruthy());
    expect(screen.getByText("league")).toBeTruthy();
    await screen.unmount();
  });

  it("hides stale results while a new filter or query is debouncing, then opens the correct team", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/explore" });
    await screen.findByText("Premier League");
    await fireEvent.press(screen.getByText("ทีม"));
    expect(screen.queryByText("Premier League")).toBeNull();
    const input = screen.getByLabelText("ค้นหาลีก ทีม หรือนักเตะ");
    await fireEvent.changeText(input, "C");
    expect(screen.getByText(/พิมพ์อย่างน้อย/)).toBeTruthy();
    catalog.mockResolvedValueOnce({
      data: [
        {
          entityType: "team",
          id: 28,
          name: "City",
          shortCode: null,
          imageUrl: null,
          founded: null,
        },
      ],
      query: "City",
      generatedAt: "2026-10-24T01:00:00Z",
    });
    await fireEvent.changeText(input, " City ");
    expect(screen.queryByText("Premier League")).toBeNull();
    await fireEvent.press(await screen.findByText("City"));
    expect(catalog.mock.lastCall?.[0]).toMatchObject({ types: "team", q: "City" });
    expect(await screen.findByText("Profile 28")).toBeTruthy();
  });
  it("opens a linked player query, retries a failed request and drills into its profile", async () => {
    catalog
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        data: [
          { entityType: "player", id: 35, displayName: "Alice", imageUrl: null, dateOfBirth: null },
        ],
        query: "Alice",
        generatedAt: "2026-10-24T01:00:00Z",
      });
    const screen = await renderRouter(routes, { initialUrl: "/explore?types=player&q=Alice" });
    await screen.findByText("ค้นหาข้อมูลไม่ได้");
    expect(catalog.mock.lastCall?.[0]).toMatchObject({ types: "player", q: "Alice" });
    await fireEvent.press(screen.getByText("ลองใหม่"));
    await fireEvent.press(await screen.findByText("Alice"));
    expect(await screen.findByText("Profile 35")).toBeTruthy();
  });
});
