import { ServiceUnavailableException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";

import type { Environment } from "../config/environment";
import { OpenAiNewsService } from "./openai-news.service";

function config(apiKey?: string, languages?: string[]) {
  return {
    get: vi.fn((key: keyof Environment) => {
      if (key === "OPENAI_API_KEY") return apiKey;
      if (key === "OPENAI_MODEL") return "gpt-5.6-sol";
      if (key === "OPENAI_TIMEOUT_MS") return 120000;
      if (key === "NEWS_ALLOWED_DOMAINS") return ["bbc.com", "reuters.com", "skysports.com"];
      if (key === "NEWS_INGESTION_LANGUAGES") return languages;
      return undefined;
    }),
  } as unknown as ConfigService<Environment, true>;
}

const job = {
  correlationId: "0198b135-d9d0-7000-8000-000000000001",
  entityId: 8,
  entityName: "Liverpool",
  entityType: "team",
  language: "th",
  query: "Liverpool football latest news",
  requestedAt: "2026-08-16T04:00:00.000Z",
  schemaVersion: 1,
  topicKey: "team:8",
  type: "ingest-topic",
} as const;

const sky = "https://www.skysports.com/football/news/11669/13398765/liverpool-confirm-signing";
const bbc = "https://www.bbc.com/sport/football/articles/club-update";
const story = {
  matchesTopic: true,
  category: "transfer",
  confidence: 0.9,
  headline: "ลิเวอร์พูลเสริมทีม",
  importance: 75,
  isBreaking: false,
  sourceIndexes: [0],
  summary: "สโมสรยืนยันการเซ็นสัญญา",
  summaryBullets: ["มีการยืนยันจากสโมสร"],
};
const translated = {
  storyIndex: 0,
  headline: "Liverpool sign a player",
  summary: "The club confirmed the signing",
  summaryBullets: ["Confirmed by the club"],
};

function setup(urls: string[], languages?: string[]) {
  const service = new OpenAiNewsService(config("openai-test-key-long-enough", languages));
  const text = "Confirmed signing [1]. New injury report [2].";
  const create = vi.fn().mockResolvedValue({
    id: "resp_search",
    status: "completed",
    output: [
      {
        type: "web_search_call",
        action: { sources: [{ title: "Uncited result", url: "https://reuters.com/sports/other" }] },
      },
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text,
            annotations: urls.map((url, index) => ({
              type: "url_citation",
              title: "Story " + index,
              url,
              start_index: index ? 41 : 18,
              end_index: index ? 44 : 21,
            })),
          },
        ],
      },
    ],
    output_text: text,
    usage: { input_tokens: 40, output_tokens: 20 },
  });
  const parse = vi.fn().mockResolvedValue({
    id: "resp_summary",
    output_parsed: { stories: [story] },
    usage: { input_tokens: 60, output_tokens: 30 },
  });
  Object.assign(service, { client: { responses: { create, parse } } });
  return { service, create, parse };
}

describe("OpenAiNewsService", () => {
  it.each([
    "ไม่พบข่าวลีกเอิงใหม่ที่ยืนยันได้ในรอบ 24 ชั่วโมง",
    "ไม่พบความเคลื่อนไหวใหม่ของ FKF Premier League ในช่วง 24 ชั่วโมง",
    "ยังไม่มีข่าวทีมสำคัญจากแหล่งที่กำหนดในรอบ 24 ชั่วโมง",
    "No verified Ligue 1 developments in latest 24-hour scan",
  ])("does not translate or publish an empty search report: %s", async (headline) => {
    const { service, parse } = setup([sky], ["th", "en"]);
    parse.mockResolvedValueOnce({ output_parsed: { stories: [{ ...story, headline }] } });
    await expect(service.research(job)).resolves.toEqual([]);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it("drops a similarly named competition before tagging or translating it", async () => {
    const { service, parse } = setup([sky], ["th", "en"]);
    parse.mockResolvedValueOnce({
      output_parsed: { stories: [{ ...story, matchesTopic: false }] },
    });
    const articles = await service.research({
      ...job,
      entityType: "league",
      entityName: "Premier League",
      topicKey: "league:8",
      query: "Premier League (Wales) football news",
    });
    expect(articles).toEqual([]);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0]![0].instructions).toContain("matchesTopic");
  });

  it("discards a pair if the translation is a search report", async () => {
    const { service, parse } = setup([sky], ["th", "en"]);
    parse.mockResolvedValueOnce({ output_parsed: { stories: [story] } }).mockResolvedValueOnce({
      output_parsed: {
        stories: [{ ...translated, headline: "No verified updates in the latest scan" }],
      },
    });
    await expect(service.research(job)).resolves.toEqual([]);
  });

  it.each([
    "No new deal for Emery after talks",
    "ยังไม่มีรายงานการบาดเจ็บเพิ่มเติมหลังตรวจร่างกาย",
    "Club announces new signing in last 24 hours",
  ])("keeps factual headlines about football: %s", async (headline) => {
    const { service, parse } = setup([sky]);
    parse.mockResolvedValueOnce({ output_parsed: { stories: [{ ...story, headline }] } });
    await expect(service.research(job)).resolves.toMatchObject([{ headline }]);
  });
  it("fails closed without a server-side OpenAI credential", async () => {
    await expect(new OpenAiNewsService(config()).research(job)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it("only summarizes cited, approved HTTPS articles, keeping identifying query parameters", async () => {
    const { service, create, parse } = setup([sky + "?id=2&utm_source=test#ref", sky + "?id=2"]);
    const result = await service.research(job);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      entities: [{ entityId: 8, entityType: "team", relevance: 1 }],
      inputTokens: 100,
      outputTokens: 50,
      primaryUrl: sky + "?id=2",
    });
    expect(result[0]?.sources).toEqual([
      expect.objectContaining({ domain: "www.skysports.com", position: 1 }),
    ]);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        include: ["web_search_call.action.sources"],
        store: false,
        tools: [
          expect.objectContaining({
            filters: { allowed_domains: ["bbc.com", "reuters.com", "skysports.com"] },
            type: "web_search",
          }),
        ],
      }),
    );
    expect(create.mock.calls[0]![0].input).toMatch(/24 hours/);
    expect(JSON.parse(parse.mock.calls[0]![0].input).sources).toEqual([
      expect.objectContaining({ index: 0, url: sky + "?id=2" }),
    ]);
    expect(parse).toHaveBeenCalledWith(expect.objectContaining({ store: false }));
  });

  it.each([
    "https://www.skysports.com/football/news/13628846/myles-lewis-skelly-arsenal",
    "https://www.skysports.com/football/manchester-united-vs-sunderland/report/559621",
  ])("accepts a direct Sky article or match report %#", async (url) => {
    const { service } = setup([url]);
    const result = await service.research(job);
    expect(result[0]?.primaryUrl).toBe(url);
  });

  it("preserves the claim and multiple citations at the same position, including a point marker", async () => {
    const { service, create, parse } = setup([]);
    const text = "The club confirmed the signing.";
    create.mockResolvedValueOnce({
      status: "completed",
      output: [
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text,
              annotations: [bbc, sky, "https://reuters.com/sports/soccer/new-signing"].map(
                (url, index) => ({
                  type: "url_citation",
                  title: "Signing",
                  url,
                  start_index: index === 2 ? text.length : 0,
                  end_index: text.length,
                }),
              ),
            },
          ],
        },
      ],
    });
    parse.mockResolvedValueOnce({
      id: "summary",
      output_parsed: { stories: [{ ...story, sourceIndexes: [0, 1, 2] }] },
    });
    const result = await service.research(job);
    const input = JSON.parse(parse.mock.calls[0]![0].input);
    expect(input.research).toContain(text);
    expect(input.research).toContain("[sourceIndex=0][sourceIndex=1][sourceIndex=2]");
    expect(result[0]?.sources).toHaveLength(3);
  });

  it.each([
    "https://www.skysports.com/news-wire?postid=1",
    "https://skysports.com/transfer-centre?live=true",
    "https://www.skysports.com/football/live-blog/12476234/old-slug",
    "https://skysports.com/football/%6cive-blog/12476234/old-slug",
    "https://www.bbc.com/sport/football",
    "https://bbc.com/sport/live/football/123",
    "https://reuters.com/",
    "https://user:secret@reuters.com/sports/story",
    "https://www.skysports.com/football/teams/liverpool",
    "http://reuters.com/sports/story",
    "https://www.bbc.com.example.com/sport/football/articles/bad",
    "https://bbc.com/sport/story?" + "x".repeat(2048),
  ])(
    "skips a rolling feed or unusable citation #%# without falling back to a search result",
    async (url) => {
      const { service, parse } = setup([url]);
      await expect(service.research(job)).resolves.toEqual([]);
      expect(parse).not.toHaveBeenCalled();
    },
  );

  it("can finish a completed search with zero cited articles without summarizing", async () => {
    const { service, parse } = setup([]);
    await expect(service.research(job)).resolves.toEqual([]);
    expect(parse).not.toHaveBeenCalled();
  });

  it("does not treat an incomplete provider search as a successful empty digest", async () => {
    const { service, create } = setup([]);
    create.mockResolvedValueOnce({ status: "incomplete", output: [], output_text: "" });
    await expect(service.research(job)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("never promotes a secondary citation when the requested primary index is missing", async () => {
    const { service, parse } = setup([bbc], ["th", "en"]);
    parse.mockResolvedValueOnce({
      id: "summary",
      output_parsed: { stories: [{ ...story, sourceIndexes: [42, 0] }] },
    });
    await expect(service.research(job)).resolves.toEqual([]);
    expect(parse).toHaveBeenCalledOnce();
  });

  it("keeps citation indices stable across discarded feeds and does not relabel an unsupported claim", async () => {
    const { service, parse } = setup(["https://www.skysports.com/news-wire?postid=1", bbc]);
    parse.mockResolvedValueOnce({
      id: "summary",
      output_parsed: { stories: [story, { ...story, headline: "Injury", sourceIndexes: [1] }] },
    });
    const result = await service.research(job);
    const input = JSON.parse(parse.mock.calls[0]![0].input);
    expect(input.sources).toEqual([expect.objectContaining({ index: 1, url: bbc })]);
    expect(input.research).toMatch(/New injury report .*\[sourceIndex=1\]/);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ primaryUrl: bbc, headline: "Injury" });
  });

  it("selects stories once and translates by story index even when translations arrive in reverse order", async () => {
    const { service, create, parse } = setup([sky, bbc], ["th", "en"]);
    const injury = { ...story, category: "injury", headline: "ข่าวบาดเจ็บ", sourceIndexes: [1, 0] };
    parse
      .mockResolvedValueOnce({ id: "summary", output_parsed: { stories: [story, injury] } })
      .mockResolvedValueOnce({
        id: "translation",
        output_parsed: {
          stories: [{ ...translated, storyIndex: 1, headline: "Injury report" }, translated],
        },
        usage: { input_tokens: 12, output_tokens: 8 },
      });
    const result = await service.research(job);
    expect(create).toHaveBeenCalledOnce();
    expect(parse).toHaveBeenCalledTimes(2);
    expect(JSON.parse(parse.mock.calls[1]![0].input)).toMatchObject({
      language: "en",
      stories: [
        { storyIndex: 0, headline: story.headline },
        { storyIndex: 1, headline: injury.headline },
      ],
    });
    expect(
      result.map(({ language, headline, primaryUrl, category }) => [
        language,
        headline,
        primaryUrl,
        category,
      ]),
    ).toEqual([
      ["th", story.headline, sky, "transfer"],
      ["th", injury.headline, bbc, "injury"],
      ["en", translated.headline, sky, "transfer"],
      ["en", "Injury report", bbc, "injury"],
    ]);
    expect(result[2]).toMatchObject({
      summaryResponseId: "translation",
      inputTokens: 52,
      outputTokens: 28,
      discoveredAt: result[0]!.discoveredAt,
    });
    expect(result[2]!.sourceFingerprint).not.toBe(result[0]!.sourceFingerprint);
    expect(result[3]!.sources).toEqual(result[1]!.sources);
  });

  it("only publishes unambiguous translation pairs, with no positional fallback", async () => {
    const { service, parse } = setup([sky, bbc], ["en", "th"]);
    parse
      .mockResolvedValueOnce({
        id: "summary",
        output_parsed: {
          stories: [
            { ...story, headline: "Signing" },
            { ...story, headline: "Injury", sourceIndexes: [1] },
          ],
        },
      })
      .mockResolvedValueOnce({
        id: "translation",
        output_parsed: {
          stories: [
            { ...translated, headline: "ข่าวบาดเจ็บ", storyIndex: 1 },
            { ...translated, storyIndex: 4 },
          ],
        },
      });
    const result = await service.research(job);
    expect(
      result.map(({ language, headline, primaryUrl }) => [language, headline, primaryUrl]),
    ).toEqual([
      ["en", "Injury", bbc],
      ["th", "ข่าวบาดเจ็บ", bbc],
    ]);
  });
});
