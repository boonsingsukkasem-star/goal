import { describe, it, expect } from "vitest";
import { profileChanges } from "./profile-changes";

const profile = {
  id: "member",
  displayName: "Fan",
  avatarUrl: "https://img.test/me",
  locale: "th-TH",
  timezone: "Asia/Bangkok",
};
describe("profileChanges", () => {
  it("only sends edited fields, retaining the exact previous value for conflict checks", () => {
    const saved = { ...profile, displayName: "  Fan  " };
    expect(profileChanges(saved, { ...profile, displayName: "  New  ", avatarUrl: " " })).toEqual({
      patch: {
        ownerId: "member",
        displayName: { before: "  Fan  ", after: "New" },
        avatarUrl: { before: profile.avatarUrl, after: null },
      },
    });
  });
  it("leaves a legacy locale and a missing display name untouched", () => {
    const saved = { ...profile, displayName: null, locale: "fr-FR" };
    expect(profileChanges(saved, { ...saved, displayName: "", timezone: " UTC " })).toEqual({
      patch: { ownerId: "member", timezone: { before: "Asia/Bangkok", after: "UTC" } },
    });
  });
  it("skips reverted edits", () => {
    expect(profileChanges(profile, { ...profile, displayName: " Fan " })).toEqual({ patch: null });
  });
  it.each([
    ["avatarUrl", "https://user:pass@site.test/avatar"],
    ["avatarUrl", "http://site.test"],
    ["displayName", " "],
    ["locale", "wrong"],
    ["timezone", "Bad/Zone"],
  ])("reports errors on changed %s", (key, value) => {
    expect(profileChanges(profile, { ...profile, [key]: value })).toEqual({ error: key });
  });
});
