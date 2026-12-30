import { describe, expect, it, jest } from "@jest/globals";
import { renderRouter, waitFor } from "expo-router/testing-library";

import HomeScreen from "../app/index";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listFootballFixtures: jest.fn(() => Promise.resolve({ data: [], nextCursor: null })),
    listTrendingFootballNews: jest.fn(() => Promise.resolve({ data: [], nextCursor: null })),
  },
}));

describe("HomeScreen", () => {
  it("renders the API-backed football home navigation", async () => {
    const screen = await renderRouter({ index: HomeScreen });
    expect(screen.getByText("GOAL")).toBeTruthy();
    expect(screen.getByText("FIXTURES")).toBeTruthy();
    expect(screen.getByText("COMMUNITY")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("TRENDING NEWS")).toBeTruthy());
  });
});
