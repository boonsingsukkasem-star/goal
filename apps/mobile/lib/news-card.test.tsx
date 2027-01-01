import { afterEach, describe, expect, it, jest } from "@jest/globals";
import type { NewsArticle } from "@goal-app/contracts";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { Alert, Linking } from "react-native";

import { goalApi } from "@/lib/api";
import { MobileNewsCard } from "./news-card";

const mockGetSession = jest.fn(async () => ({
  data: { session: { user: { id: "member" }, access_token: "first" } },
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: { recordNewsEngagement: jest.fn(async () => ({ recorded: true })) },
}));

const article: NewsArticle = {
  category: "breaking",
  confidence: 0.91,
  discoveredAt: "2026-08-17T00:00:00.000Z",
  entities: [],
  headline: "ข่าวฟุตบอลล่าสุด",
  id: "0198b135-d9d0-7000-8000-000000000001",
  importance: 90,
  isBreaking: true,
  language: "th",
  primaryUrl: "https://reuters.com/sports/story",
  sources: [
    {
      domain: "reuters.com",
      title: "Football update",
      url: "https://reuters.com/sports/story",
    },
  ],
  summary: "สรุปข่าวจากแหล่งข้อมูลที่ตรวจสอบได้",
  summaryBullets: ["ข้อเท็จจริงสำคัญ"],
  topicKey: "global:breaking",
  updatedAt: "2026-08-17T00:00:00.000Z",
};

describe("MobileNewsCard", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });
  it("shows complete text and distinguishes citations from one publisher, including the original", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const summary = "An English summary with full context. ".repeat(25).trim();
    const url = "https://reuters.com/sports/second";
    const screen = await render(
      <MobileNewsCard
        owner="member"
        article={{
          ...article,
          language: "en",
          summary,
          summaryBullets: ["First point", "Last point"],
          sources: [...article.sources, { domain: "reuters.com", title: "Second report", url }],
        }}
      />,
    );
    expect(screen.getByText("✦ " + summary).props.numberOfLines).toBeUndefined();
    expect(screen.getByText("• Last point")).toBeTruthy();
    expect(screen.getByText("Football update")).toBeTruthy();
    expect(screen.getByText(/AI summary/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Second report"));
    expect(open).toHaveBeenLastCalledWith(url);
    await fireEvent.press(screen.getByText(/Read original story/));
    expect(open).toHaveBeenLastCalledWith(article.primaryUrl);
    await waitFor(() => expect(goalApi.recordNewsEngagement).toHaveBeenCalledTimes(2));
  });
  it("opens the citation but never credits a different member after leaving the app", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    mockGetSession.mockResolvedValueOnce({
      data: { session: { user: { id: "other" }, access_token: "second" } },
    });
    const screen = await render(<MobileNewsCard owner="member" article={article} />);
    await fireEvent.press(screen.getByText("reuters.com ↗"));
    expect(open).toHaveBeenCalledWith(article.primaryUrl);
    expect(goalApi.recordNewsEngagement).not.toHaveBeenCalled();
  });
  it("never logs engagement if a link cannot open or is not a safe HTTPS source", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const open = jest.spyOn(Linking, "openURL").mockRejectedValueOnce(new Error("offline"));
    const screen = await render(
      <MobileNewsCard owner="member" article={{ ...article, primaryUrl: "file:///invalid" }} />,
    );
    await fireEvent.press(screen.getByText("reuters.com ↗"));
    await fireEvent.press(screen.getByText(/อ่านต้นฉบับ/));
    expect(open).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(2);
    expect(goalApi.recordNewsEngagement).not.toHaveBeenCalled();
  });
  it("keeps citations and AI disclosure visible on native", async () => {
    const screen = await render(<MobileNewsCard article={article} />);
    expect(screen.getByText("reuters.com ↗")).toBeTruthy();
    expect(screen.getByText(/สรุปโดย AI/)).toBeTruthy();
  });
});
