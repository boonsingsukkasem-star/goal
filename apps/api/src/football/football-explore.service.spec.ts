import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { FootballProviderEntityService } from "./football-provider-entity.service";
import { FootballExploreService } from "./football-explore.service";

function createService() {
  const entities = {
    list: vi.fn().mockResolvedValue({ data: [], hasMore: false, message: null }),
  } as unknown as FootballProviderEntityService;
  return { entities, service: new FootballExploreService(entities) };
}

describe("FootballExploreService", () => {
  it.each([1, 2, 4, 7])(
    "continues each category independently with limit %s and uneven lengths",
    async (limit) => {
      const { entities, service } = createService();
      vi.mocked(entities.list).mockImplementation(async (kind, { perPage, offset = 0 }) => {
        const total = { league: 1, team: 7, player: 4 }[kind];
        const rows = Array.from({ length: total }, (_, i) => ({
          entityType: kind,
          id: i + 1,
          imageUrl: null,
          name: "Team",
          shortCode: null,
          displayName: "Player",
          dateOfBirth: null,
          founded: null,
          type: null,
        }));
        return {
          data: rows.slice(offset, offset + perPage),
          hasMore: offset + perPage < total,
          source: "saved",
          message: null,
        };
      });
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const result = await service.explore({ limit, cursor });
        expect(result.data.length).toBeLessThanOrEqual(limit);
        seen.push(...result.data.map((item) => item.entityType + item.id));
        expect(seen.length).toBeLessThanOrEqual(12);
        cursor = result.nextCursor ?? undefined;
      } while (cursor);
      expect(seen).toEqual([
        "league1",
        "team1",
        "player1",
        "team2",
        "player2",
        "team3",
        "player3",
        "team4",
        "player4",
        "team5",
        "team6",
        "team7",
      ]);
    },
  );

  it("pins search source, reports missing categories and rejects changed or invalid continuations", async () => {
    const { entities, service } = createService();
    const teams = Array.from({ length: 2 }, (_, i) => ({
      entityType: "team" as const,
      id: i + 1,
      imageUrl: null,
      name: "Team",
      shortCode: null,
      founded: null,
    }));
    vi.mocked(entities.list).mockImplementation(async (kind, { offset = 0, source }) => {
      if (kind === "player") throw new Error("unavailable");
      if (offset) expect(source).toBe("saved");
      return {
        data: teams.slice(offset, offset + 1),
        source: "saved",
        hasMore: offset === 0,
        message: "แสดงผลจากข้อมูลที่บันทึกไว้",
      };
    });
    const input = { q: "United", types: "team,player", limit: 1 };
    const first = await service.explore(input);
    expect(first.unavailableTypes).toEqual(["player"]);
    expect(first.message).toContain("บันทึก");
    expect(first.nextCursor).toEqual(expect.any(String));
    const cursor = first.nextCursor!;
    for (const change of [{ cursor: "bad" }, { q: "City" }, { limit: 4 }, { types: "team" }]) {
      await expect(service.explore({ ...input, cursor, ...change })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    const last = await service.explore({ ...input, cursor });
    expect(last.data[0]?.id).toBe(2);
    expect(last.nextCursor).toBeNull();
  });
  it("searches API-Football through the provider gateway", async () => {
    const { entities, service } = createService();
    vi.mocked(entities.list).mockResolvedValue({
      data: [
        {
          dateOfBirth: null,
          displayName: "Player One",
          entityType: "player",
          id: 301,
          imageUrl: null,
        },
      ],
      hasMore: false,
      message: null,
    });

    const result = await service.explore({ limit: 10, q: " Player ", types: "player" });

    expect(entities.list).toHaveBeenCalledWith("player", {
      page: 1,
      perPage: 10,
      query: "Player",
    });
    expect(result.data[0]).toMatchObject({ entityType: "player", id: 301 });
  });

  it("keeps matching clubs when another category is unavailable and surfaces total failures", async () => {
    const { entities, service } = createService();
    vi.mocked(entities.list)
      .mockRejectedValueOnce(new Error("provider"))
      .mockResolvedValueOnce({
        data: [
          {
            entityType: "team",
            id: 2,
            name: "Club",
            shortCode: null,
            imageUrl: null,
            founded: null,
          },
        ],
        hasMore: false,
        message: null,
      });
    await expect(service.explore({ q: "Club" })).resolves.toMatchObject({ data: [{ id: 2 }] });
    vi.mocked(entities.list).mockRejectedValue(new Error("provider"));
    await expect(service.explore({ q: "Club" })).rejects.toThrow("temporarily unavailable");
  });

  it("round-robins mixed entity types so one provider list cannot starve the others", async () => {
    const { entities, service } = createService();
    vi.mocked(entities.list).mockImplementation(async (type) => ({
      data:
        type === "league"
          ? [
              {
                entityType: "league" as const,
                id: 1,
                imageUrl: null,
                name: "League",
                shortCode: null,
                type: null,
              },
            ]
          : type === "team"
            ? [
                {
                  entityType: "team" as const,
                  founded: null,
                  id: 2,
                  imageUrl: null,
                  name: "Team",
                  shortCode: null,
                },
              ]
            : [
                {
                  dateOfBirth: null,
                  displayName: "Player",
                  entityType: "player" as const,
                  id: 3,
                  imageUrl: null,
                },
              ],
      hasMore: false,
      message: null,
    }));

    const result = await service.explore({ limit: 3 });
    expect(result.data.map((item) => item.entityType)).toEqual(["league", "team", "player"]);
  });

  it("rejects normalized whitespace, unknown types, and unbounded limits defensively", async () => {
    const { service } = createService();
    await expect(service.explore({ q: "  " })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.explore({ types: "club" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.explore({ limit: 51 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("coerces query-string limits defensively outside the validation-pipe runtime", async () => {
    const { entities, service } = createService();
    await service.explore({ limit: "10", types: "team" });
    expect(entities.list).toHaveBeenCalledWith("team", {
      page: 1,
      perPage: 10,
      query: null,
    });
  });
});
