import { describe, expect, it, vi } from "vitest";
import { AiAnalysisService } from "./ai-analysis.service";

const id = "0198b135-d9d0-7000-8000-000000000042";
const row = {
  id,
  generation_id: "0198b135-d9d0-7000-8000-000000000043",
  status: "failed",
  updated_at: new Date(Date.now() - 60_000).toISOString(),
  result: null,
  left_id: 12,
  right_id: 33,
  entity_type: "team",
  language: "en",
};

function setup(data: Record<string, unknown>[]) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data }),
    maybeSingle: vi.fn().mockResolvedValue({ data: data[0] }),
  };
  const from = vi.fn().mockReturnValue(query);
  const database = { getClient: () => ({ from }) };
  const retryMatch = vi.fn().mockResolvedValue(undefined);
  return {
    query,
    from,
    retryMatch,
    service: new AiAnalysisService(
      {} as never,
      database as never,
      database as never,
      {} as never,
      {} as never,
      { retryMatch } as never,
      {} as never,
    ),
  };
}

describe("AI result status", () => {
  it("scopes a linked analysis to its ID, fixture and language without returning another milestone", async () => {
    const { query, service, retryMatch } = setup([]);
    query.maybeSingle.mockResolvedValueOnce({ data: { id: 42 } });
    const result = await service.getMatchAnalysis(42, "en", id);
    expect(query.eq.mock.calls.slice(0, 3)).toEqual([
      ["fixture_id", 42],
      ["language", "en"],
      ["id", id],
    ]);
    expect(result).toEqual({ analysis: null, fixtureId: 42, status: null, updatedAt: null });
    expect(retryMatch).not.toHaveBeenCalled();
  });

  it("reads the status of the requested analysis without querying an unrelated generation", async () => {
    const { service, query } = setup([{ ...row, error_code: "OPENAI_KEY_INVALID" }]);
    const match = await service.getMatchAnalysis(42, "en", id);
    expect(query.eq).toHaveBeenCalledWith("id", id);
    expect(match).toMatchObject({ status: "failed", failureReason: "service_unavailable" });
  });

  it.each([
    ["OPENAI_QUOTA_EXHAUSTED", "service_unavailable"],
    ["OPENAI_ACCESS_DENIED", "service_unavailable"],
    ["OPENAI_KEY_INVALID", "service_unavailable"],
    ["OPENAI_KEY_EXPIRED", "service_unavailable"],
    ["OPENAI_RATE_LIMITED", "service_unavailable"],
    ["OPENAI_UNAVAILABLE", "service_unavailable"],
    ["OPENAI_TIMEOUT", "service_unavailable"],
    ["private-provider-text", "generation_failed"],
    [null, "generation_failed"],
  ])("exposes only an actionable cause for %s", async (code, reason) => {
    const { service, query } = setup([{ ...row, error_code: code }]);
    const match = await service.getMatchAnalysis(42, "en");
    const comparison = await service.getComparison(id, {} as never);
    for (const response of [match, comparison]) {
      expect(response).toMatchObject({ status: "failed", failureReason: reason });
      if (code) expect(JSON.stringify(response)).not.toContain(code);
    }
    for (const [cols] of query.select.mock.calls) {
      expect(cols).toContain("error_code");
      expect(cols).not.toContain("snapshot");
    }
  });

  it("only retries the outbox handoff once for an overdue queued match, and still returns status if publishing fails", async () => {
    const { service, retryMatch } = setup([
      { ...row, status: "queued", error_code: "OPENAI_TIMEOUT" },
    ]);
    retryMatch.mockRejectedValue(new Error("temporarily offline"));
    for (let i = 0; i < 3; i++) {
      const result = await service.getMatchAnalysis(42, "en");
      expect(result.status).toBe("queued");
      expect(result).not.toHaveProperty("failureReason");
    }
    expect(retryMatch.mock.calls).toEqual([[id, row.generation_id]]);
  });
  it("does not dispatch recently queued, terminal, or running work", async () => {
    for (const data of [
      row,
      { ...row, status: "running" },
      { ...row, status: "queued", updated_at: new Date().toISOString() },
    ]) {
      const { service, retryMatch } = setup([data]);
      await service.getMatchAnalysis(42, "en");
      expect(retryMatch).not.toHaveBeenCalled();
    }
  });
  it.each([0, -1, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid fixture IDs before reading a match or charging a request",
    async (fixtureId) => {
      const { service, from } = setup([]);
      await expect(service.getMatchAnalysis(fixtureId, "th")).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        service.requestMatchAnalysis(fixtureId, "th", {} as never),
      ).rejects.toMatchObject({ status: 400 });
      expect(from).not.toHaveBeenCalled();
    },
  );
});
