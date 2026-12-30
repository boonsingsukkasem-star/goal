import { HttpException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { AuthPrincipal } from "../auth/auth-principal";
import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { SupabaseUserService } from "../auth/supabase-user.service";
import type { FootballReadService } from "../football/football-read.service";
import type { AiOutboxService } from "../platform/queue/ai-outbox.service";
import type { NotificationsService } from "../notifications/notifications.service";
import { AiAnalysisService } from "./ai-analysis.service";
import type { OpenAiFootballService } from "./openai-football.service";

const principal: AuthPrincipal = {
  accessToken: "user-access-token",
  email: "fan@example.com",
  expiresAt: 1_800_000_000,
  providers: ["email"],
  userId: "0198b135-d9d0-7000-8000-000000000001",
};

function setup(reservation: Record<string, unknown>) {
  const maybeSingle = vi.fn().mockResolvedValue({
    data: {
      provider_last_processed_at: "2026-08-16T04:00:00.000Z",
      updated_at: "2026-08-16T04:00:00.000Z",
    },
    error: null,
  });
  const rpc = vi.fn().mockResolvedValue({ data: [reservation], error: null });
  const client = {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ maybeSingle }),
      }),
    }),
    rpc,
  };
  const dispatchPending = vi.fn().mockResolvedValue({ published: 1 });
  const service = new AiAnalysisService(
    { get: vi.fn().mockReturnValue(20) } as never,
    { getClient: () => client } as unknown as SupabaseAdminService,
    { getClient: () => client } as unknown as SupabaseUserService,
    { getFixture: vi.fn().mockResolvedValue({ id: 42 }) } as unknown as FootballReadService,
    {} as OpenAiFootballService,
    { dispatchPending } as unknown as AiOutboxService,
    { stageAiContextNotifications: vi.fn() } as unknown as NotificationsService,
  );
  return { dispatchPending, rpc, service };
}

describe("AiAnalysisService reservations", () => {
  it("returns a queued reservation and immediately attempts durable outbox dispatch", async () => {
    const { dispatchPending, rpc, service } = setup({
      analysis_id: "0198b135-d9d0-7000-8000-000000000002",
      analysis_status: "queued",
      quota_remaining: 19,
      reservation_outcome: "queued",
    });

    await expect(service.requestMatchAnalysis(42, "th", principal)).resolves.toEqual({
      fixtureId: 42,
      quotaRemaining: 19,
      status: "queued",
    });
    expect(rpc).toHaveBeenCalledWith(
      "reserve_ai_match_analysis",
      expect.objectContaining({
        p_expected_source_updated_at: "2026-08-16T04:00:00.000Z",
        p_fixture_id: 42,
        p_input_snapshot: { id: 42 },
      }),
    );
    expect(dispatchPending).toHaveBeenCalledOnce();
  });

  it("returns HTTP 429 from the explicit transactional quota outcome", async () => {
    const { dispatchPending, service } = setup({
      analysis_id: null,
      analysis_status: "failed",
      quota_remaining: 0,
      reservation_outcome: "quota_exhausted",
    });

    const error = await service.requestMatchAnalysis(42, "th", principal).catch((cause) => cause);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect(dispatchPending).not.toHaveBeenCalled();
  });
});

describe("AI worker failure states", () => {
  it.each([
    [1, "rate_limit_exceeded", "queued"],
    [8, "rate_limit_exceeded", "failed"],
    [1, "insufficient_quota", "failed"],
  ] as const)(
    "keeps retriable delivery %i in the queue until terminal failure",
    async (deliveryCount, code, expected) => {
      const team = (id: number) => ({
        team: { id, name: "Club", founded: null, shortCode: null, imageUrl: null },
        fixtures: [],
      });
      const query = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis() };
      const client = {
        from: vi.fn(() => query),
        rpc: vi
          .fn()
          .mockResolvedValue({
            data: [{ left_snapshot: team(1), right_snapshot: team(2) }],
            error: null,
          }),
      };
      const service = new AiAnalysisService(
        {} as never,
        { getClient: () => client } as never,
        {} as never,
        {} as never,
        { compareEntities: vi.fn().mockRejectedValue({ status: 429, code }) } as never,
        {} as never,
        {} as never,
      );
      await expect(
        service.process(
          {
            type: "compare-entities",
            entityType: "team",
            leftId: 1,
            rightId: 2,
            comparisonId: "comparison",
            generationId: "generation",
            sourceFingerprint: "fingerprint",
            language: "th",
            schemaVersion: 1,
            requestedAt: new Date().toISOString(),
            correlationId: "correlation",
          },
          { deliveryCount, messageId: "message" },
        ),
      ).rejects.toThrow(/OPENAI_/);
      expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ status: expected }));
      expect(query.eq).toHaveBeenCalledWith("generation_id", "generation");
      expect(query.eq).toHaveBeenCalledWith("source_fingerprint", "fingerprint");
    },
  );
});
