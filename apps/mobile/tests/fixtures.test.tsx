import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import { goalApi } from "@/lib/api";
import FixturesScreen from "../app/fixtures";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listFootballFixtures: jest.fn(async () => ({
      data: [],
      nextCursor: null,
      feed: { issueCode: "plan" },
    })),
  },
}));

describe("FixturesScreen", () => {
  it("distinguishes provider outages from empty days and filters by match state", async () => {
    const screen = await renderRouter({ index: FixturesScreen });
    await waitFor(() => expect(screen.getByText(/API-Football/)).toBeTruthy());
    expect(screen.queryByText("ไม่มีการแข่งขันในช่วงนี้")).toBeNull();
    await fireEvent.press(screen.getByText("RESULTS"));
    await waitFor(() =>
      expect(goalApi.listFootballFixtures).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "finished", order: "desc" }),
      ),
    );
    await fireEvent.press(screen.getByText("UPCOMING"));
    await waitFor(() =>
      expect(goalApi.listFootballFixtures).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "upcoming", order: "asc" }),
      ),
    );
  });
});
