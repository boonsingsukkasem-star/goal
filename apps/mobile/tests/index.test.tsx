import { describe, expect, it, jest } from "@jest/globals";
import { renderRouter, waitFor } from "expo-router/testing-library";

import { goalApi } from "@/lib/api";
import HomeScreen from "../app/index";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listFootballFixtures: jest.fn(({ liveOnly, status }: { liveOnly?: boolean; status?: string }) =>
      Promise.resolve({
        data:
          liveOnly || status
            ? []
            : [
                {
                  id: 42,
                  participants: [],
                  startsAt: "2026-12-29T12:00:00Z",
                  isLive: false,
                  league: { name: "Example league" },
                  state: { code: null, name: "รออัปเดตผล" },
                },
              ],
        nextCursor: null,
      }),
    ),
    listTrendingFootballNews: jest.fn(() =>
      Promise.resolve({ data: [], nextCursor: null, feedStatus: "unavailable" }),
    ),
  },
}));

describe("HomeScreen", () => {
  it("renders the API-backed football home navigation", async () => {
    const screen = await renderRouter({ index: HomeScreen });
    expect(screen.getByText("GOAL")).toBeTruthy();
    expect(screen.getByText("FIXTURES")).toBeTruthy();
    expect(screen.getByText("COMMUNITY")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("TRENDING NEWS")).toBeTruthy());
    expect(goalApi.listFootballFixtures).toHaveBeenCalledWith(
      expect.objectContaining({ liveOnly: true }),
    );
    expect(screen.getByText("รออัปเดตผล")).toBeTruthy();
    expect(screen.getByText(/ข่าวมาแรงไม่พร้อมให้บริการ/)).toBeTruthy();
    expect(screen.queryByText("ยังไม่มีข่าวล่าสุด")).toBeNull();
  });
});
