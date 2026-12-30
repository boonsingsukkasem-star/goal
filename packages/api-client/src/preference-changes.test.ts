import { describe, expect, it } from "vitest";
import type { NotificationPreferences } from "./generated/models";
import { preferenceChanges } from "./preference-changes";

const saved: NotificationPreferences = {
  goal: true,
  redCard: true,
  yellowCard: false,
  aiContext: true,
  allowLiveDuringQuietHours: false,
  halftimeFulltime: true,
  lineup: true,
  kickoffReminder: true,
  newsBreaking: false,
  substitution: false,
  trendingNews: false,
  quietHoursEnabled: true,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  timezone: "Asia/Bangkok",
};

describe("preferenceChanges", () => {
  it("only patches changed fields and preserves false", () => {
    expect(
      preferenceChanges(saved, {
        ...saved,
        goal: false,
        lineup: undefined,
        timezone: " Asia/Bangkok ",
      }),
    ).toEqual({ goal: false });
  });
  it("returns an empty patch after reverting all edits", () => {
    expect(preferenceChanges(saved, { yellowCard: false })).toEqual({});
  });
  it("normalizes the timezone without mutating the draft", () => {
    const edits = { timezone: " Asia/Tokyo " };
    expect(preferenceChanges(saved, edits)).toEqual({ timezone: "Asia/Tokyo" });
    expect(edits.timezone).toBe(" Asia/Tokyo ");
  });
});
