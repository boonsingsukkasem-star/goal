import { describe, expect, it, vi } from "vitest";

import openApi from "../../../openapi/goal-api.json";

import type { ApiRequestError } from "./index";
import {
  ApiResponseValidationError,
  configureGoalApi,
  exploreFootballCatalog,
  getFootballFixture,
  goalFetch,
  listMyFavorites,
  listFootballComparisonOptions,
  listFootballFixtures,
  validatedSuccessOperations,
} from "./index";

describe("Orval Goal API client", () => {
  it("bounds a stalled public response body without cancelling the parent or sibling", async () => {
    vi.useFakeTimers();
    try {
      const owner = new AbortController();
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => new Promise(() => {}) })
        .mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }));
      configureGoalApi({ baseUrl: "https://api.example.test", fetcher });
      const stuck = listFootballFixtures({ liveOnly: true }, { signal: owner.signal });
      const failed = expect(stuck).rejects.toThrow("timed out");
      await expect(listFootballFixtures({}, { signal: owner.signal })).resolves.toMatchObject({
        data: [],
      });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(fetcher.mock.calls[0]?.[1].signal.aborted).toBe(true);
      await failed;
      expect(owner.signal.aborted).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("passes tab cancellation through to a pending public read and ignores a late response", async () => {
    const tab = new AbortController();
    let complete!: (response: Response) => void;
    const fetcher = vi.fn().mockReturnValue(
      new Promise<Response>((r) => {
        complete = r;
      }),
    );
    configureGoalApi({ baseUrl: "https://api.example.test", fetcher });
    const pending = listFootballFixtures({}, { signal: tab.signal });
    tab.abort();
    expect(fetcher.mock.calls[0]?.[1].signal.aborted).toBe(true);
    complete(Response.json({ data: [], nextCursor: null }));
    await expect(pending).rejects.toThrow("cancelled");
  });
  it("does not silently send unconfigured requests to a local server", async () => {
    vi.resetModules();
    const client = await import("./index");
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
    try {
      await expect(client.listFootballFixtures()).rejects.toThrow("Goal API is not configured");
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      fetcher.mockRestore();
    }
  });

  it("keeps the destination paired with the session while authentication is pending", async () => {
    const first = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const second = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    configureGoalApi({
      baseUrl: "https://api.example.test",
      getAccessToken: async () => "first-session",
      fetcher: first,
    });
    const pending = listMyFavorites();
    configureGoalApi({ baseUrl: "https://other.example.test", fetcher: second });
    await pending;
    expect(second).not.toHaveBeenCalled();
    expect(first.mock.calls[0]?.[0]).toBe("https://api.example.test/v1/community/me/favorites");
    expect(first.mock.calls[0]?.[1].headers.get("authorization")).toBe("Bearer first-session");
  });

  it("loads only public reads without a session when secure storage is unavailable", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const getAccessToken = vi.fn().mockRejectedValue(new Error("Keychain unavailable"));
    configureGoalApi({ baseUrl: "https://api.example.test", fetcher, getAccessToken });

    for (const [path, item] of Object.entries(openApi.paths)) {
      for (const [method, operation] of Object.entries(item)) {
        if (!("responses" in operation)) continue;
        const url = path.replace(/\{[^}]+\}/g, "42") + "?language=th";
        const request = goalFetch(url, { method });
        if (method === "get" && !("security" in operation)) {
          await expect(request, path).resolves.toBeUndefined();
          expect(fetcher.mock.lastCall?.[1].headers.has("authorization")).toBe(false);
          expect(getAccessToken).not.toHaveBeenCalled();
        } else {
          await expect(request, path).rejects.toThrow("Keychain unavailable");
          expect(fetcher).not.toHaveBeenCalled();
        }
        fetcher.mockClear();
        getAccessToken.mockClear();
      }
    }
    await expect(goalFetch("/v1/football/private")).rejects.toThrow("Keychain unavailable");
  });

  it("does not send a member request cancelled during authentication", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn();
    configureGoalApi({
      baseUrl: "https://api.example.test",
      fetcher,
      getAccessToken: async () => {
        controller.abort();
        return "stale";
      },
    });
    await expect(
      goalFetch("/v1/community/me/favorites", { signal: controller.signal }),
    ).rejects.toThrow("cancelled");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps an explicit owner's credential when the active session changes", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const getAccessToken = vi.fn().mockResolvedValue("other-account");
    configureGoalApi({ baseUrl: "https://api.example.test", fetcher, getAccessToken });

    await listFootballFixtures(undefined, { headers: { Authorization: "Bearer original-owner" } });

    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetcher.mock.calls[0]?.[1].headers.get("authorization")).toBe("Bearer original-owner");
  });

  it("has a runtime validator for every successful generated operation", () => {
    const documentedOperations = Object.entries(openApi.paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, operation]) =>
        "responses" in operation &&
        Object.keys(operation.responses).some((status) => status.startsWith("2"))
          ? [`${method.toUpperCase()} ${path}`]
          : [],
      ),
    );

    expect([...validatedSuccessOperations].sort()).toEqual(documentedOperations.sort());
  });

  it("encodes generated fixture filters", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ data: [], nextCursor: null }), { status: 200 }),
      );
    configureGoalApi({ baseUrl: "https://api.goal.co.th/", fetcher });

    await expect(listFootballFixtures({ leagueId: 8, limit: 10 })).resolves.toEqual({
      data: [],
      nextCursor: null,
    });
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://api.goal.co.th/v1/football/fixtures?leagueId=8&limit=10",
    );
  });

  it("encodes generated catalog search filters", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [],
          generatedAt: "2026-08-17T00:00:00.000Z",
          query: "Liverpool",
        }),
        { status: 200 },
      ),
    );
    configureGoalApi({ baseUrl: "https://api.goal.co.th/", fetcher });

    await exploreFootballCatalog({ limit: 10, q: "Liverpool", types: "team,player" });
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://api.goal.co.th/v1/football/explore?limit=10&q=Liverpool&types=team%2Cplayer",
    );
  });

  it("encodes page-based comparison options", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [],
          generatedAt: "2026-09-07T00:00:00.000Z",
          hasMore: true,
          page: 2,
          perPage: 20,
          query: "Salah",
        }),
        { status: 200 },
      ),
    );
    configureGoalApi({ baseUrl: "https://api.goal.co.th/", fetcher });

    await listFootballComparisonOptions({
      entityType: "player",
      page: 2,
      perPage: 20,
      q: "Salah",
    });
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://api.goal.co.th/v1/football/comparison-options?entityType=player&page=2&perPage=20&q=Salah",
    );
  });

  it.each(["FAVORITES_FULL", "MATCH_FOLLOWS_FULL", "RATE_LIMITED"])(
    "preserves %s from the API",
    async (code) => {
      const error = { message: "Limit", code, requestId: "0198b135-d9d0-7000-8000-000000000001" };
      configureGoalApi({
        baseUrl: "https://api.goal.co.th",
        fetcher: vi.fn().mockResolvedValue(Response.json({ error }, { status: 429 })),
      });
      await expect(listMyFavorites()).rejects.toMatchObject({ code, status: 429 });
    },
  );
  it("rejects a non-standard API error body", async () => {
    configureGoalApi({
      baseUrl: "https://api.goal.co.th",
      fetcher: vi.fn().mockResolvedValue(new Response("{}", { status: 503 })),
    });
    await expect(listFootballFixtures()).rejects.toMatchObject({
      name: "ApiRequestError",
      status: 503,
    } satisfies Partial<ApiRequestError>);
  });

  it("preserves the standard error code and request ID", async () => {
    configureGoalApi({
      baseUrl: "https://api.goal.co.th",
      fetcher: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: "NOT_FOUND",
              message: "Fixture not found",
              requestId: "0198b135-d9d0-7000-8000-000000000001",
            },
          }),
          { status: 404 },
        ),
      ),
    });
    await expect(getFootballFixture(42)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Fixture not found",
      requestId: "0198b135-d9d0-7000-8000-000000000001",
      status: 404,
    });
  });

  it("maps canonical xG statistics and GOAL momentum points through the generated fixture client", async () => {
    const fixture = {
      awayScore: 0,
      events: [],
      formations: [],
      homeScore: 1,
      id: 42,
      isLive: true,
      league: { id: 8, imageUrl: null, name: "Premier League" },
      lengthMinutes: 90,
      lineups: [],
      name: "Home vs Away",
      participants: [],
      momentum: [
        {
          extraMinute: null,
          id: 90,
          minute: 23,
          periodId: 1,
          teamId: 101,
          value: 10.92,
        },
      ],
      resultInfo: null,
      scores: [],
      seasonId: 2026,
      startsAt: "2026-08-16T19:00:00.000Z",
      state: { code: "INPLAY_1ST_HALF", id: 2, name: "1st Half" },
      statistics: [
        {
          teamId: 101,
          typeCode: "EXPECTED_GOALS",
          typeId: 5304,
          typeName: "Expected Goals (xG)",
          value: 1.42,
        },
      ],
    };
    configureGoalApi({
      baseUrl: "https://api.goal.co.th",
      fetcher: vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture), { status: 200 })),
    });

    await expect(getFootballFixture(42)).resolves.toMatchObject({
      momentum: [{ minute: 23, value: 10.92 }],
      statistics: [{ typeCode: "EXPECTED_GOALS", value: 1.42 }],
    });
  });

  it("rejects a successful response that violates the generated runtime contract", async () => {
    configureGoalApi({
      baseUrl: "https://api.goal.co.th",
      fetcher: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: "not-an-array", nextCursor: null }), {
          status: 200,
        }),
      ),
    });

    await expect(listFootballFixtures()).rejects.toBeInstanceOf(ApiResponseValidationError);
  });
});
