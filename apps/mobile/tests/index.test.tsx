import type { NewsArticlePage, NewsArticlePageDataItem } from "@goal-app/api-client";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { useLocalSearchParams } from "expo-router";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Text } from "react-native";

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
    listFootballNews: jest.fn(async () => ({
      data: [],
      nextCursor: null,
      feedStatus: "unavailable",
    })),
  },
}));

const story: NewsArticlePageDataItem = {
  id: "c7776560-bdac-4eb8-bf7e-f4dbde209ba2",
  headline: "ผลการแข่งขันประจำสัปดาห์",
  language: "th",
  discoveredAt: "2026-10-18T19:10:00Z",
  updatedAt: "2026-10-18T19:10:00Z",
  summary: "สรุปผลการแข่งขัน",
  category: "match",
  confidence: 0.9,
  entities: [],
  importance: 70,
  isBreaking: false,
  primaryUrl: "https://example.org/match",
  sources: [{ domain: "example.org", title: "Match", url: "https://example.org/match" }],
  summaryBullets: ["ผลการแข่งขัน"],
  topicKey: "match",
};
const saved: NewsArticlePage = { data: [story], nextCursor: null, feedStatus: "stale" };
const fresh: NewsArticlePage = {
  data: [{ ...story, headline: "วิเคราะห์ก่อนเกมคืนนี้" }],
  nextCursor: null,
  feedStatus: "current",
};
const trending = jest.mocked(goalApi.listTrendingFootballNews);
const latest = jest.mocked(goalApi.listFootballNews);
function NewsDestination() {
  const { tab, articleId, language } = useLocalSearchParams();
  return (
    <Text>
      {String(tab ?? "latest")} / {String(language ?? "th")} / {String(articleId ?? "feed")}
    </Text>
  );
}
const routes = { index: HomeScreen, news: NewsDestination };

describe("HomeScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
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
  it("shows saved Thai news with its Bangkok date, and opens the Latest tab instead of Trending", async () => {
    latest.mockResolvedValueOnce(saved);
    const screen = await renderRouter(routes);
    expect(latest).toHaveBeenCalledWith({ language: "th", limit: 3 });
    expect(screen.getByText("SAVED NEWS")).toBeTruthy();
    expect(screen.queryByText("TRENDING NEWS")).toBeNull();
    expect(screen.queryByText("LATEST NEWS")).toBeNull();
    expect(screen.getByText(/ข่าวมาแรง.*ข่าวที่บันทึกไว้.*ลองใหม่/)).toBeTruthy();
    expect(screen.getByText(story.headline)).toBeTruthy();
    expect(screen.getByText(/19 ต.ค. 2569/)).toBeTruthy();
    await fireEvent.press(screen.getAllByText("VIEW ALL")[1]!);
    expect(screen.getByText("latest / th / feed")).toBeTruthy();
  });
  it("falls back on a failed trending request, then restores Trending and its link on retry without another Latest call", async () => {
    trending.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(fresh);
    latest.mockResolvedValueOnce(saved);
    const screen = await renderRouter(routes);
    expect(screen.getByText("SAVED NEWS")).toBeTruthy();
    const fixtureCalls = jest.mocked(goalApi.listFootballFixtures).mock.calls.length;
    await fireEvent.press(screen.getByText(/ข่าวมาแรง.*ลองใหม่/));
    expect(trending).toHaveBeenCalledTimes(2);
    expect(goalApi.listFootballFixtures).toHaveBeenCalledTimes(fixtureCalls);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(screen.getByText("TRENDING NEWS")).toBeTruthy();
    expect(screen.getByText(fresh.data[0]!.headline)).toBeTruthy();
    expect(screen.queryByText(story.headline)).toBeNull();
    expect(screen.queryByText(/ข่าวมาแรง.*ลองใหม่/)).toBeNull();
    await fireEvent.press(screen.getAllByText("VIEW ALL")[1]!);
    expect(screen.getByText("trending / th / feed")).toBeTruthy();
  });
  it("does not replace an intentionally empty current Trending feed", async () => {
    trending.mockResolvedValueOnce({ ...fresh, data: [] });
    const screen = await renderRouter(routes);
    expect(screen.getByText("ยังไม่มีข่าวล่าสุด")).toBeTruthy();
    expect(latest).not.toHaveBeenCalled();
  });
  it("labels a current fallback as latest and links the exact story", async () => {
    latest.mockResolvedValueOnce(fresh);
    const screen = await renderRouter(routes);
    expect(screen.getByText("LATEST NEWS")).toBeTruthy();
    expect(screen.getByText(/ข่าวมาแรง.*ลองใหม่/)).toBeTruthy();
    await fireEvent.press(screen.getByText(fresh.data[0]!.headline));
    expect(screen.getByText("latest / th / " + story.id)).toBeTruthy();
  });
  it.each([fresh, saved])(
    "skips the second request for a populated $feedStatus Trending feed",
    async (page) => {
      trending.mockResolvedValueOnce(page);
      const screen = await renderRouter(routes);
      expect(screen.getByText(page.data[0]!.headline)).toBeTruthy();
      expect(latest).not.toHaveBeenCalled();
      if (page.feedStatus === "stale") {
        expect(screen.getByText(/ข่าวมาแรงยังไม่อัปเดต/)).toBeTruthy();
      }
      await fireEvent.press(screen.getAllByText("VIEW ALL")[1]!);
      expect(screen.getByText("trending / th / feed")).toBeTruthy();
    },
  );
  it("keeps saved content after a failed refresh and exposes a retry that restores current results", async () => {
    latest.mockResolvedValueOnce(saved).mockRejectedValueOnce(new Error("offline"));
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText(/ข่าวมาแรง.*ลองใหม่/));
    expect(screen.getByText("SAVED NEWS")).toBeTruthy();
    expect(screen.getByText(story.headline)).toBeTruthy();
    trending.mockResolvedValueOnce(fresh);
    await fireEvent.press(screen.getByText(/โหลดข่าวไม่ได้.*ลองใหม่/));
    expect(screen.getByText("TRENDING NEWS")).toBeTruthy();
    expect(screen.getByText(fresh.data[0]!.headline)).toBeTruthy();
  });
});
