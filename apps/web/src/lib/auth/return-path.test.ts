import { expect, it } from "vitest";

import { authReturnPath } from "./return-path";

it.each([
  "/match/12",
  "/match/12?tab=lineups",
  "/match/12?tab=lineups&language=en",
  "/match/12?language=en",
  "/match/12?tab=stats",
  "/match/12?tab=ai",
  "/match/12?tab=ai&language=th",
  "/match/12?tab=ai&language=en&analysisId=0198b135-d9d0-7000-8000-000000000042",
  "/league/39?seasonId=2026",
  "/team/3",
  "/player/1",
  "/league/2",
  "/compare",
  "/community",
  "/news",
  "/news?language=en",
])("returns members to %s", (path) => expect(authReturnPath(path)).toBe(path));

it.each([
  "https://example.com",
  "//example.com",
  "/\\example.com",
  "/login",
  "/match/../admin",
  "/match/12?tab=lineups&next=https://example.com",
  "/match/12?tab=lineups&language=en&next=/news",
  "/match/12?language=en&language=th",
  "/match/12?language=fr",
  "/team/12?language=en",
  "/compare?url=x",
  "/match/42?tab=ai&language=en&next=/news",
  "/match/42?tab=ai&language=en&analysisId=not-an-id",
  "/match/42?tab=ai&language=en&language=th",
  "/match/9007199254740992",
  "/league/39?seasonId=0",
  "/league/39?seasonId=9007199254740992",
  "/league/39?seasonId=5&next=//example.com",
  "/news?language=en&next=https://example.com",
  "/news?language=en#section",
  ["/news"],
  null,
])("rejects an unexpected return path %j", (path) => expect(authReturnPath(path)).toBe("/account"));
