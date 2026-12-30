import { describe, expect, it } from "@jest/globals";
import { notificationDestination } from "@/lib/route-ids";

describe("notification links", () => {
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
