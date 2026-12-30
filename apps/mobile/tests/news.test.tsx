import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";

import { goalApi } from "@/lib/api";
import NewsScreen from "../app/news";

jest.mock("@/lib/api", () => ({
  goalApi: {
    listTrendingFootballNews: jest.fn(async () => ({
      data: [
        {
          id: "story",
          category: "breaking",
          headline: "Earlier report",
          discoveredAt: "2026-12-01T00:00:00Z",
          summary: "Saved",
          summaryBullets: [],
          sources: [],
        },
      ],
      nextCursor: null,
      feedStatus: "stale",
    })),
    listFootballNews: jest.fn(async ({ articleId }: { articleId?: string }) => ({
      data: [],
      nextCursor: null,
      feedStatus: articleId ? undefined : "unavailable",
    })),
  },
}));
jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: null, loading: false }),
}));

describe("NewsScreen", () => {
  it("keeps saved articles visible and labels stale trending news when opened from Home", async () => {
    const screen = await renderRouter({ news: NewsScreen }, { initialUrl: "/news?tab=trending" });
    await waitFor(() => expect(screen.getByText("Earlier report")).toBeTruthy());
    expect(screen.getByText(/ข่าวมาแรงยังไม่อัปเดต/)).toBeTruthy();
  });

  it("opens a notification by article ID without forcing Thai and can return to the language feed", async () => {
    const id = "c7776560-bdac-4eb8-bf7e-f4dbde209ba2";
    const screen = await renderRouter(
      { news: NewsScreen },
      { initialUrl: "/news?articleId=" + id },
    );
    await waitFor(() =>
      expect(goalApi.listFootballNews).toHaveBeenCalledWith({ articleId: id, limit: 1 }),
    );
    expect(screen.getByText("ไม่พบข่าวนี้")).toBeTruthy();
    await fireEvent.press(screen.getByText("← ดูข่าวทั้งหมด"));
    await waitFor(() =>
      expect(screen.getByText("ข่าวล่าสุดไม่พร้อมให้บริการชั่วคราว")).toBeTruthy(),
    );
    expect(screen.queryByText("ยังไม่มีข่าวในหมวดนี้")).toBeNull();
    await fireEvent.press(screen.getByText("English"));
    await waitFor(() =>
      expect(goalApi.listFootballNews).toHaveBeenLastCalledWith(
        expect.objectContaining({ language: "en" }),
      ),
    );
  });
});
