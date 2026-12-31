import type { NewsArticle } from "@goal-app/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NewsCard } from "@/components/news/news-card";

import { NewsFeed, refreshTargets, visiblePersonalPage } from "./news-feed";

const article: NewsArticle = {
  category: "general",
  confidence: 0.9,
  discoveredAt: "2026-08-17T00:00:00.000Z",
  entities: [],
  headline: "ลิเวอร์พูลยืนยันข่าวล่าสุด",
  id: "0198b135-d9d0-7000-8000-000000000001",
  importance: 70,
  isBreaking: false,
  language: "th",
  primaryUrl: "https://bbc.com/sport/football/story",
  sources: [
    {
      domain: "bbc.com",
      title: "Liverpool update",
      url: "https://bbc.com/sport/football/story",
    },
  ],
  summary: "สรุปข่าวที่เขียนใหม่จากข้อเท็จจริงในแหล่งข่าว",
  summaryBullets: ["ยืนยันโดยแหล่งข่าวที่ระบุ"],
  topicKey: "team:8",
  updatedAt: "2026-08-17T00:00:00.000Z",
};

describe("NewsCard", () => {
  it("links only the named profiles on the full story, never a bare research tag", () => {
    const tagged: NewsArticle = {
      ...article,
      entities: [{ entityType: "league", entityId: 2257, relevance: 1 }],
      headlineProfiles: [
        { entityType: "team", entityId: 8, name: "Liverpool" },
        { entityType: "league", entityId: 12, name: "Copa del Rey", country: "Spain" },
        { entityType: "player", entityId: 11, name: "Alex Smith" },
      ],
    };
    const html = renderToStaticMarkup(createElement(NewsCard, { article: tagged, expanded: true }));
    expect(html).toContain('href="/team/8"');
    expect(html).toContain('href="/league/12"');
    expect(html).toContain('href="/player/11"');
    expect(html).toContain("Copa del Rey · Spain");
    expect(html).not.toContain("/league/2257");
    expect(renderToStaticMarkup(createElement(NewsCard, { article: tagged }))).not.toContain(
      "/team/8",
    );
  });

  it("warns readers when an existing story links to a changing feed", () => {
    const primaryUrl = "https://www.skysports.com/news-wire?ref=2";
    const html = renderToStaticMarkup(
      createElement(NewsCard, {
        article: {
          ...article,
          primaryUrl,
          sources: [{ domain: "skysports.com", title: "News wire", url: primaryUrl }],
        },
        expanded: true,
      }),
    );
    expect(html).toContain("หน้ารวมข่าวที่อัปเดตต่อเนื่อง");
    expect(html).toContain('href="https://www.skysports.com/news-wire?ref=2"');
  });

  it("renders AI disclosure and a visible clickable citation", () => {
    const html = renderToStaticMarkup(createElement(NewsCard, { article }));
    expect(html).toContain("สรุปโดย AI");
    expect(html).toContain("bbc.com");
    expect(html).toContain('href="https://bbc.com/sport/football/story"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
});

describe("NewsFeed", () => {
  it("warns about delayed updates, dates the lead story and hides its breaking badge", () => {
    const html = renderToStaticMarkup(
      createElement(NewsFeed, {
        feedStatus: "stale",
        initialLatest: [{ ...article, isBreaking: true }],
      }),
    );
    expect(html).toContain("ข่าวใหม่อัปเดตล่าช้า");
    expect(html).toContain(article.discoveredAt);
    expect(html).not.toContain("● Breaking");
    expect(html).toContain("สรุปโดย AI");
    expect(html).toContain("/news?language=en");
  });

  it("distinguishes an unavailable feed from an empty category", () => {
    const html = renderToStaticMarkup(createElement(NewsFeed, { feedStatus: "unavailable" }));
    expect(html).toContain("ระบบอัปเดตข่าวไม่พร้อมใช้งานชั่วคราว");
    expect(html).toContain("ลองใหม่");
    expect(html).not.toContain("ยังไม่มีข่าวในหมวดนี้");
  });
});

describe("news refresh and session changes", () => {
  it("does not display another account's stories or errors after logout or change of account", () => {
    const page = { owner: "alice", data: [], error: true };
    expect(visiblePersonalPage(page, "alice")).toBe(page);
    expect(visiblePersonalPage(page, "bob")).toBeNull();
    expect(visiblePersonalPage(page, null)).toBeNull();
    expect(visiblePersonalPage(page, undefined)).toBeNull();
  });
  it("refreshes the visible source and feed status without requesting private data for guests", () => {
    expect(refreshTargets("personalized", true)).toEqual(["latest", "personalized"]);
    expect(refreshTargets("personalized", false)).toEqual(["latest"]);
    expect(refreshTargets("transfer", false)).toEqual(["latest", "transfer"]);
    expect(refreshTargets("trending", true)).toEqual(["latest", "trending"]);
    expect(refreshTargets("latest", true)).toEqual(["latest"]);
  });
});
