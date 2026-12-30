import { expect, it } from "vitest";

import { authReturnPath } from "./return-path";

it.each(["/match/12", "/team/3", "/player/1", "/league/2", "/compare", "/community", "/news"])(
  "returns members to %s",
  (path) => expect(authReturnPath(path)).toBe(path),
);

it.each([
  "https://example.com",
  "//example.com",
  "/\\example.com",
  "/login",
  "/match/../admin",
  "/compare?url=x",
  ["/news"],
  null,
])("rejects an unexpected return path %j", (path) => expect(authReturnPath(path)).toBe("/account"));
