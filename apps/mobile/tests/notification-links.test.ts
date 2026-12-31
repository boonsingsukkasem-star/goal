import { describe, expect, it, jest } from "@jest/globals";
import { notificationDestination, openNotification } from "@/lib/route-ids";

describe("notification links", () => {
  it("uses the dashboard language for match alerts and preserves an explicit news edition", () => {
    expect(notificationDestination({ category: "goal", fixtureId: 2 }, true)).toMatchObject({
      params: { fixtureId: "2", language: "en" },
    });
    expect(notificationDestination({ category: "breaking_news", language: "th" }, true)).toEqual({
      pathname: "/news",
    });
    expect(
      notificationDestination({ category: "lineup", language: "en", fixtureId: 2 }),
    ).toMatchObject({ params: { language: "en", tab: "lineups" } });
  });
  it("opens lineups directly and returns from localized news to its feed", () => {
    expect(
      notificationDestination({
        fixtureId: 42,
        category: "goal",
        language: "en",
        analysisId: "0198b135-d9d0-7000-8000-000000000007",
      }),
    ).toEqual({
      pathname: "/match/[fixtureId]",
      params: { fixtureId: "42", language: "en" },
    });
    expect(notificationDestination({ category: "lineup", fixtureId: 42 })).toEqual({
      pathname: "/match/[fixtureId]",
      params: { fixtureId: "42", tab: "lineups" },
    });
    const articleId = "0198b135-d9d0-7000-8000-000000000004";
    expect(
      notificationDestination({ category: "trending_news", articleId, language: "en" }),
    ).toEqual({
      pathname: "/news",
      params: { articleId, language: "en", tab: "trending" },
    });
    expect(
      notificationDestination({ category: "breaking_news", articleId, language: "bad" }),
    ).toEqual({
      pathname: "/news",
      params: { articleId },
    });
  });
  it("opens legacy news at the feed and deep-links a validated AI job in its original language", () => {
    for (const category of ["breaking_news", "trending_news"]) {
      expect(notificationDestination({ category, url: "https://not-a-target.test" })).toEqual({
        pathname: "/news",
        ...(category === "trending_news" && { params: { tab: "trending" } }),
      });
    }
    const analysisId = "0198b135-d9d0-7000-8000-000000000003";
    expect(notificationDestination({ fixtureId: 42, analysisId, language: "en" })).toEqual({
      pathname: "/match/[fixtureId]",
      params: { fixtureId: "42", tab: "ai", language: "en", analysisId },
    });
    expect(
      notificationDestination({
        fixtureId: "42",
        category: "ai_context",
        analysisId: "../../external",
        language: "bad",
      }),
    ).toEqual({
      pathname: "/match/[fixtureId]",
      params: { fixtureId: "42", tab: "ai", language: "th" },
    });
    expect(
      notificationDestination({ fixtureId: 42, category: "ai_context", language: "en" }),
    ).toEqual({
      pathname: "/match/[fixtureId]",
      params: { fixtureId: "42", tab: "ai", language: "en" },
    });
    expect(notificationDestination({ analysisId, fixtureId: "bad", language: "en" })).toBeNull();
  });
  it("records a valid tap independently of navigation and falls back to the inbox", () => {
    const markRead = jest
      .fn<(id: string) => Promise<unknown>>()
      .mockRejectedValue(new Error("offline"));
    expect(openNotification(undefined, markRead)).toBe("/community");
    const notificationId = "0198b135-d9d0-7000-8000-000000000003";
    expect(openNotification({ notificationId, url: "https://example.com" }, markRead)).toBe(
      "/community",
    );
    expect(markRead).toHaveBeenCalledWith(notificationId);
    expect(openNotification({ notificationId: "bad", fixtureId: 42 }, markRead)).toMatchObject({
      params: { fixtureId: "42" },
    });
    expect(markRead).toHaveBeenCalledTimes(1);
  });
  it("uses only valid notification targets, falling back to the attached fixture", () => {
    expect(notificationDestination({ articleId: "not-a-uuid", fixtureId: "52" })).toEqual({
      pathname: "/match/[fixtureId]",
      params: { fixtureId: "52" },
    });
    expect(notificationDestination({ fixtureId: "2e3" })).toBeNull();
    expect(notificationDestination({ fixtureId: true })).toBeNull();
    expect(notificationDestination({ fixtureId: 9007199254740992 })).toBeNull();
    const articleId = "c7776560-bdac-4eb8-bf7e-f4dbde209ba2";
    expect(notificationDestination({ articleId, fixtureId: 5 })).toEqual({
      pathname: "/news",
      params: { articleId },
    });
  });
});
