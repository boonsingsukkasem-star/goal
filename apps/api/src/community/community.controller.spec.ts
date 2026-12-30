import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { AuthPrincipal } from "../auth/auth-principal";
import { CommunityController } from "./community.controller";
import type { CommunityService } from "./community.service";

const principal = { userId: "user-1" } as AuthPrincipal;

function setup() {
  const setFollow = vi.fn().mockResolvedValue({ fixtureId: 42 });
  const controller = new CommunityController({ setFollow } as unknown as CommunityService);
  return { controller, setFollow };
}

describe("CommunityController match follows", () => {
  it.each([0, -1, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid fixture or team ID %s on fan endpoints",
    (id) => {
      const { controller } = setup();
      expect(() => controller.getHeatmap(id)).toThrow(BadRequestException);
      expect(() => controller.cheer(id, { teamId: 101 }, principal)).toThrow(BadRequestException);
      expect(() => controller.cheer(42, { teamId: id }, principal)).toThrow(BadRequestException);
    },
  );

  it.each([0, -1, Number.MAX_SAFE_INTEGER + 1])(
    "rejects fixture %s before either follow mutation",
    (id) => {
      const { controller, setFollow } = setup();
      expect(() => controller.followMatch(id, {}, principal)).toThrow(BadRequestException);
      expect(() => controller.unfollowMatch(id, principal)).toThrow(BadRequestException);
      expect(setFollow).not.toHaveBeenCalled();
    },
  );

  it("preserves valid fixture IDs and alert preferences", async () => {
    const { controller, setFollow } = setup();
    const input = { notificationsEnabled: false };
    await controller.followMatch(42, input, principal);
    await controller.unfollowMatch(42, principal);
    expect(setFollow).toHaveBeenNthCalledWith(1, 42, true, input, principal);
    expect(setFollow).toHaveBeenNthCalledWith(2, 42, false, {}, principal);
  });
});
