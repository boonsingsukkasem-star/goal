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
  const retryComparison = vi.fn().mockResolvedValue(undefined);
  const service = new AiAnalysisService(
    { get: vi.fn().mockReturnValue(20) } as never,
    { getClient: () => client } as unknown as SupabaseAdminService,
    { getClient: () => client } as unknown as SupabaseUserService,
    {
      getFixture: vi.fn().mockResolvedValue({ id: 42 }),
      getTeam: async (id: number) => ({
        team: { id, name: "Club", founded: null, shortCode: null, imageUrl: null },
        fixtures: [],
      }),
    } as unknown as FootballReadService,
    {} as OpenAiFootballService,
    { dispatchPending, retryComparison } as unknown as AiOutboxService,
    { stageAiContextNotifications: vi.fn() } as unknown as NotificationsService,
  );
  return { dispatchPending, retryComparison, rpc, service, maybeSingle };
}

describe("AI comparisons", () => {
  const comparisonId = "0198b135-d9d0-7000-8000-000000000042";
  const queued = {
    id: comparisonId,
    generation_id: "0198b135-d9d0-7000-8000-000000000043",
    entity_type: "player",
    language: "th",
    left_id: 12,
    right_id: 34,
    result: null,
    status: "queued",
    updated_at: new Date(Date.now() - 60_000).toISOString(),
  };

  it.each(["leftId", "rightId"] as const)(
    "rejects an unsafe %s before loading a rounded identity",
    async (field) => {
      const { service, rpc } = setup({
        comparison_id: comparisonId,
        comparison_status: "queued",
        quota_remaining: 19,
      });
      await expect(
        service.requestComparison(
          {
            entityType: "team",
            language: "th",
            leftId: 12,
            rightId: 34,
            [field]: Number.MAX_SAFE_INTEGER + 1,
          },
          principal,
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("keeps matched player stats in the reservation and worker, preserving missing values", async () => {
    const getPlayer = async (id: number) => ({
      player: { id, displayName: `Player ${id}`, dateOfBirth: null, imageUrl: null },
      recentFixtures: [
        {
          fixtureId: 70,
          fixtureName: "A vs B",
          startsAt: "2026-10-26T10:00:00.000Z",
          jerseyNumber: 10,
          teamId: id === 12 ? 101 : 102,
        },
      ],
    });
    const rows = [
      {
        fixture_id: 70,
        player_id: 12,
        team_id: 101,
        statistics: [
          {
            games: { minutes: 87, rating: "7.4", number: 10 },
            goals: { total: 1, assists: null },
            shots: { total: 3, on: 2 },
            extra: "unrelated upstream field",
          },
        ],
      },
      { fixture_id: 70, player_id: 34, team_id: 101, statistics: [{ goals: { total: 5 } }] },
    ];
    const stats = { select: vi.fn().mockReturnThis(), in: vi.fn() };
    stats.in.mockReturnValueOnce(stats).mockResolvedValueOnce({ data: rows, error: null });
    const update = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis() };
    const rpc = vi.fn().mockResolvedValue({
      data: [{ comparison_id: comparisonId, comparison_status: "queued", quota_remaining: 3 }],
      error: null,
    });
    const compareEntities = vi.fn().mockResolvedValue({ content: { headline: "A vs B" } });
    const client = {
      from: (table: string) => (table === "football_fixture_player_statistics" ? stats : update),
      rpc,
    };
    const service = new AiAnalysisService(
      { get: () => 20 } as never,
      { getClient: () => client } as never,
      {} as never,
      { getPlayer } as never,
      { compareEntities } as never,
      { dispatchPending: vi.fn() } as never,
      {} as never,
    );
    const input = { entityType: "player", leftId: 12, rightId: 34, language: "th" } as const;
    const response = await service.requestComparison(input, principal);
    expect(response).toEqual({ comparisonId, status: "queued", quotaRemaining: 3 });
    const reservation = rpc.mock.calls[0]![1];
    expect(reservation.p_left_snapshot.recentFixtures[0].statistics).toMatchObject({
      games: { minutes: 87, rating: 7.4 },
      goals: { total: 1, assists: null },
      shots: { total: 3, on: 2 },
    });
    expect(reservation.p_left_snapshot.recentFixtures[0].statistics).not.toHaveProperty("extra");
    expect(reservation.p_right_snapshot.recentFixtures[0]).not.toHaveProperty("statistics");
    rpc.mockResolvedValue({
      data: [
        {
          left_snapshot: reservation.p_left_snapshot,
          right_snapshot: reservation.p_right_snapshot,
        },
      ],
      error: null,
    });
    await service.process(
      {
        ...input,
        type: "compare-entities",
        comparisonId,
        generationId: "generation",
        sourceFingerprint: "fingerprint",
        schemaVersion: 1,
        requestedAt: new Date().toISOString(),
        correlationId: "correlation",
      },
      { deliveryCount: 1, messageId: "message" },
    );
    expect(compareEntities).toHaveBeenCalledWith(
      "player",
      reservation.p_left_snapshot,
      reservation.p_right_snapshot,
      "th",
    );
    expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ status: "completed" }));
  });
  it("recovers a delayed publish for the current generation across repeated owner polls without reserving again", async () => {
    const { service, maybeSingle, rpc, retryComparison, dispatchPending } = setup({});
    maybeSingle.mockResolvedValue({ data: queued, error: null });
    retryComparison.mockRejectedValue(new Error("queue unavailable"));
    for (let i = 0; i < 3; i++) {
      await expect(service.getComparison(comparisonId, principal)).resolves.toMatchObject({
        status: "queued",
        comparisonId,
        result: null,
      });
    }
    expect(retryComparison.mock.calls).toEqual([[comparisonId, queued.generation_id]]);
    expect(dispatchPending).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("never retries hidden, fresh, running or terminal comparisons", async () => {
    const { service, maybeSingle, retryComparison } = setup({});
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(service.getComparison(comparisonId, principal)).rejects.toMatchObject({
      status: 404,
    });
    for (const row of [
      { ...queued, updated_at: new Date().toISOString() },
      { ...queued, status: "running" },
      { ...queued, status: "failed" },
    ]) {
      maybeSingle.mockResolvedValueOnce({ data: row, error: null });
      await service.getComparison(comparisonId, principal);
    }
    expect(retryComparison).not.toHaveBeenCalled();
  });
});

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
        rpc: vi.fn().mockResolvedValue({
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
