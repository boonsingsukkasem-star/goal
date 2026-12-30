import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { FootballComparisonCatalogService } from "./football-comparison-catalog.service";
import type { FootballProviderEntityService } from "./football-provider-entity.service";
import { ApiFootballRequestError } from "./provider/api-football.service";

function setup() {
  const entities = {
    list: vi.fn().mockResolvedValue({ data: [], hasMore: false, message: null }),
  } as unknown as FootballProviderEntityService;
  return { entities, service: new FootballComparisonCatalogService(entities) };
}

describe("FootballComparisonCatalogService", () => {
  it("keeps saved search pages on the same catalog while the provider recovers", async () => {
    const { entities, service } = setup();
    vi.mocked(entities.list).mockResolvedValue({
      data: [],
      hasMore: false,
      message: "ข้อมูลที่บันทึกไว้",
      source: "saved",
    });
    const result = await service.list({
      q: "United",
      entityType: "team",
      page: 2,
      source: "saved",
    });
    expect(entities.list).toHaveBeenCalledWith(
      "team",
      expect.objectContaining({ source: "saved", page: 2 }),
    );
    expect(result).toMatchObject({ source: "saved", message: "ข้อมูลที่บันทึกไว้" });
  });
  it("browses a requested team page through the shared catalog", async () => {
    const { entities, service } = setup();
    vi.mocked(entities.list).mockResolvedValue({
      data: [
        {
          entityType: "team",
          founded: 1892,
          id: 8,
          imageUrl: "https://media.api-sports.io/football/teams/40.png",
          name: "Liverpool",
          shortCode: "LIV",
        },
      ],
      hasMore: true,
      message: null,
    });

    const result = await service.list({ entityType: "team", page: 2, perPage: 20 });

    expect(entities.list).toHaveBeenCalledWith("team", {
      page: 2,
      perPage: 20,
      query: null,
    });
    expect(result).toMatchObject({
      data: [{ entityType: "team", id: 8, name: "Liverpool" }],
      hasMore: true,
      page: 2,
    });
  });

  it("normalizes player search before calling the gateway", async () => {
    const { entities, service } = setup();
    const result = await service.list({ entityType: "player", page: "3", q: " Salah " });
    expect(entities.list).toHaveBeenCalledWith("player", {
      page: 3,
      perPage: 20,
      query: "Salah",
    });
    expect(result).toMatchObject({ data: [], page: 3, query: "Salah" });
  });

  it("returns an accessible empty catalog page as success", async () => {
    const { service } = setup();
    await expect(service.list({ entityType: "player" })).resolves.toMatchObject({
      data: [],
      hasMore: false,
      page: 1,
    });
  });

  it("reports provider outages on subsequent player pages as 503, preserving the cursor", async () => {
    const { entities, service } = setup();
    vi.mocked(entities.list).mockRejectedValue(new ApiFootballRequestError("provider", 403));
    await expect(service.list({ page: 2, q: "Salah" })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(entities.list).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid bounds before calling the gateway", async () => {
    const { entities, service } = setup();
    await expect(service.list({ page: 0 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list({ perPage: 51 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list({ q: "x" })).rejects.toBeInstanceOf(BadRequestException);
    expect(entities.list).not.toHaveBeenCalled();
  });
});
