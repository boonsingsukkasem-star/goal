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
        {
          fixtureId: 69,
          fixtureName: "A vs C",
          teamId: 101,
          jerseyNumber: 10,
          startsAt: "2026-10-20T10:00:00.000Z",
          participation: "unused",
          minutes: 0,
          goals: null,
          assists: null,
          rating: null,
        },
        {
          fixtureId: 68,
          fixtureName: "D vs A",
          teamId: 101,
          jerseyNumber: 10,
          startsAt: "2026-10-19T10:00:00.000Z",
          participation: "substitute",
          minutes: 0,
          goals: 0,
          assists: 1,
          rating: null,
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
      {
        fixture_id: 69,
        player_id: 12,
        team_id: 101,
        statistics: [
          {
            games: { minutes: 0, rating: "0" },
            goals: { total: 0, assists: 0 },
            shots: { total: 0, on: 0 },
          },
        ],
      },
      {
        fixture_id: 68,
        player_id: 12,
        team_id: 101,
        statistics: [{ games: { minutes: 0, rating: "0" }, goals: { total: 0, assists: 1 } }],
      },
      { fixture_id: 70, player_id: 34, team_id: 101, statistics: [{ goals: { total: 5 } }] },
      {
        fixture_id: 70,
        player_id: 34,
        team_id: 102,
        statistics: [
          {
            games: { minutes: null, rating: null },
            goals: { total: null, conceded: 0 },
            cards: { yellow: 0, red: 0 },
          },
        ],
      },
    ];
    const stats = { select: vi.fn().mockReturnThis(), in: vi.fn() };
    stats.in.mockReturnValueOnce(stats).mockResolvedValueOnce({
      data: [
        { id: 70, state_code: "FT", players: rows.filter((row) => row.fixture_id === 70) },
        { id: 69, state_code: "AET", players: rows.filter((row) => row.fixture_id === 69) },
        { id: 68, state_code: "2H", players: rows.filter((row) => row.fixture_id === 68) },
      ],
      error: null,
    });
    const rpc = vi.fn().mockResolvedValue({
      data: [{ comparison_id: comparisonId, comparison_status: "queued", quota_remaining: 3 }],
      error: null,
    });
    const compareEntities = vi.fn().mockResolvedValue({ content: { headline: "A vs B" } });
    const client = {
      from: () => stats,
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
    expect(reservation.p_prompt_version).toBe("entity-compare-v3");
    expect(
      reservation.p_left_snapshot.recentFixtures.map((f: { stateCode: string }) => f.stateCode),
    ).toEqual(["FT", "AET", "2H"]);
    expect(reservation.p_right_snapshot.recentFixtures[1].stateCode).toBe("AET");
    expect(reservation.p_left_snapshot.recentFixtures[1]).not.toHaveProperty("statistics");
    expect(reservation.p_left_snapshot.recentFixtures[2].statistics).toMatchObject({
      games: { minutes: 0, rating: null },
      goals: { total: 0, assists: 1 },
    });
    expect(reservation.p_left_snapshot.recentFixtures[0].statistics).toMatchObject({
      games: { minutes: 87, rating: 7.4 },
      goals: { total: 1, assists: null },
      shots: { total: 3, on: 2 },
    });
    expect(reservation.p_left_snapshot.recentFixtures[0].statistics).not.toHaveProperty("extra");
    expect(reservation.p_right_snapshot.recentFixtures[0]).not.toHaveProperty("statistics");
    rpc
      .mockResolvedValueOnce({
        data: {
          outcome: "claimed",
          attempt: 1,
          left_snapshot: {
            ...reservation.p_left_snapshot,
            recentFixtures: reservation.p_left_snapshot.recentFixtures.map(
              (fixture: { fixtureId: number }) =>
                fixture.fixtureId === 69
                  ? { ...fixture, goals: 0, assists: 0, statistics: rows[1]!.statistics[0] }
                  : fixture,
            ),
          },
          right_snapshot: reservation.p_right_snapshot,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: "completed", error: null });
    await service.process(
      {
        ...input,
        type: "compare-entities",
        comparisonId,
        generationId: "generation",
        sourceFingerprint: "fingerprint",
        schemaVersion: 1,
        requestedAt: "2027-01-01T04:20:50.000Z",
        correlationId: "correlation",
      },
      { deliveryCount: 1, messageId: "message" },
    );
    expect(compareEntities).toHaveBeenCalledWith(
      "player",
      reservation.p_left_snapshot,
      reservation.p_right_snapshot,
      "th",
      "2027-01-01T04:20:50.000Z",
    );
    expect(rpc).toHaveBeenCalledWith(
      "finish_ai_job_v2",
      expect.objectContaining({
        p_generation: expect.objectContaining({ content: { headline: "A vs B" } }),
        p_error_code: null,
      }),
    );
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
  it.each(["match", "comparison"])(
    "defers a newer %s snapshot without claiming the old result or charging again",
    async (kind) => {
      const { dispatchPending, rpc, service } = setup({
        reservation_outcome: "source_busy",
        should_enqueue: false,
      });
      const request =
        kind === "match"
          ? service.requestMatchAnalysis(42, "th", principal)
          : service.requestComparison(
              { entityType: "team", language: "th", leftId: 12, rightId: 34 },
              principal,
            );
      await expect(request).rejects.toMatchObject({ status: 503 });
      expect(rpc).toHaveBeenCalledOnce();
      expect(dispatchPending).toHaveBeenCalledOnce();
    },
  );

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
        p_prompt_version: "match-companion-v3",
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

const jobBase = {
  schemaVersion: 1,
  language: "th",
  generationId: "0198b135-d9d0-7000-8000-000000000067",
  correlationId: "0198b135-d9d0-7000-8000-000000000068",
  requestedAt: "2026-08-16T04:00:00.000Z",
} as const;
const workerJobs = [
  {
    ...jobBase,
    type: "analyze-match",
    analysisId: "0198b135-d9d0-7000-8000-000000000069",
    fixtureId: 42,
    sourceUpdatedAt: "2026-08-16T04:00:00.123Z",
  },
  {
    ...jobBase,
    type: "compare-entities",
    comparisonId: "0198b135-d9d0-7000-8000-000000000070",
    entityType: "team",
    leftId: 1,
    rightId: 2,
    sourceFingerprint: "f".repeat(32),
  },
] as const;
const metadata = { deliveryCount: 1, messageId: "ai-test-message" };
function worker(attempt = 1) {
  const team = (id: number) => ({
    team: { id, name: "Club", founded: null, shortCode: null, imageUrl: null },
    fixtures: [],
  });
  const input_snapshot = {
    id: 42,
    name: "Home vs Away",
    isLive: false,
    participants: [],
    league: { id: 1, name: "League", imageUrl: null },
    seasonId: 1,
    startsAt: jobBase.requestedAt,
    homeScore: 1,
    awayScore: 0,
    events: [],
    formations: [],
    lineups: [],
    lengthMinutes: 90,
    state: { code: "FT", id: 5, name: "Full Time" },
    scores: [],
    resultInfo: null,
  };
  const rpc = vi.fn().mockResolvedValueOnce({
    data: {
      outcome: "claimed",
      attempt,
      input_snapshot,
      left_snapshot: team(1),
      right_snapshot: team(2),
    },
    error: null,
  });
  const generate = vi.fn().mockResolvedValue({
    content: { summary: { short: "Home won" }, confidence: 0.9 },
    responseId: "resp-test",
    inputTokens: 20,
    outputTokens: 10,
  });
  const stage = vi.fn().mockResolvedValue(undefined);
  const service = new AiAnalysisService(
    {} as never,
    { getClient: () => ({ rpc }) } as never,
    {} as never,
    {} as never,
    { model: "model", analyzeMatch: generate, compareEntities: generate } as never,
    {} as never,
    { stageAiContextNotifications: stage } as never,
  );
  return { service, rpc, generate, stage };
}

describe.each(workerJobs)("guarded $type worker", (job) => {
  it("does not infer again when the last allowed attempt lost its lease", async () => {
    const { service, rpc, generate } = worker(9);
    rpc.mockResolvedValueOnce({ data: "failed", error: null });
    await service.process(job, metadata);
    expect(generate).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "finish_ai_job_v2",
      expect.objectContaining({
        p_job: job,
        p_attempt: 9,
        p_error_code: "GENERATION_FAILED",
        p_terminal: true,
        p_generation: null,
      }),
    );
  });
  it("replays a hard provider refusal without calling the model again", async () => {
    const { service, rpc, generate } = worker();
    generate.mockRejectedValueOnce({ status: 401, code: "expired_secret_key" });
    rpc
      .mockRejectedValueOnce(new Error("lost reply"))
      .mockResolvedValueOnce({ data: "already_finished", error: null })
      .mockResolvedValueOnce({ data: { outcome: "already_finished" }, error: null });
    await service.process(job, metadata);
    await service.process(job, { ...metadata, deliveryCount: 2 });
    expect(generate).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
    expect(rpc).toHaveBeenCalledWith(
      "finish_ai_job_v2",
      expect.objectContaining({
        p_job: job,
        p_error_code: "OPENAI_KEY_EXPIRED",
        p_terminal: true,
        p_generation: null,
      }),
    );
  });
  it("submits only the claimed generation and alerts only on acknowledged match completion", async () => {
    const { service, rpc, generate, stage } = worker();
    rpc.mockResolvedValueOnce({ data: "completed", error: null });
    await service.process(job, metadata);
    expect(generate).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenNthCalledWith(1, "claim_ai_job_v2", { p_job: job });
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      "finish_ai_job_v2",
      expect.objectContaining({
        p_job: job,
        p_attempt: 1,
        p_terminal: false,
        p_error_code: null,
        p_generation: expect.objectContaining({ model: "model", responseId: "resp-test" }),
      }),
    );
    if (job.type === "analyze-match")
      expect(stage).toHaveBeenCalledWith(42, job.analysisId, "Home won", 0.9);
    else expect(stage).not.toHaveBeenCalled();
  });
  it.each(["already_finished", "stale_attempt"])(
    "does not fan out a %s outcome",
    async (outcome) => {
      const { service, rpc, stage } = worker();
      rpc.mockResolvedValueOnce({ data: outcome, error: null });
      await service.process(job, metadata);
      expect(stage).not.toHaveBeenCalled();
    },
  );
  it.each(["already_finished", "superseded"])(
    "does not call the model for a %s claim",
    async (outcome) => {
      const { service, rpc, generate } = worker();
      rpc.mockReset().mockResolvedValue({ data: { outcome }, error: null });
      await service.process(job, metadata);
      expect(generate).not.toHaveBeenCalled();
    },
  );
  it("leaves busy claims retriable while the first worker may still commit", async () => {
    const { service, rpc, generate } = worker();
    rpc.mockReset().mockResolvedValue({ data: { outcome: "in_progress" }, error: null });
    await expect(service.process(job, metadata)).rejects.toMatchObject({ status: 503 });
    expect(generate).not.toHaveBeenCalled();
  });
  it("replays an uncertain success without repeating inference or overwriting the result", async () => {
    const { service, rpc, generate, stage } = worker();
    rpc
      .mockRejectedValueOnce(new Error("lost reply"))
      .mockResolvedValueOnce({ data: "already_finished", error: null })
      .mockResolvedValueOnce({ data: { outcome: "already_finished" }, error: null });
    await service.process(job, metadata);
    await service.process(job, { ...metadata, deliveryCount: 2 });
    expect(generate).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
    expect(stage).not.toHaveBeenCalled();
  });
  it.each([
    [1, "rate_limit_exceeded", "OPENAI_RATE_LIMITED", false],
    [8, "rate_limit_exceeded", "OPENAI_RATE_LIMITED", true],
    [1, "insufficient_quota", "OPENAI_QUOTA_EXHAUSTED", true],
    [1, "expired_secret_key", "OPENAI_KEY_EXPIRED", true],
  ] as const)(
    "attempt %i safely stores %s before retry/ack",
    async (attempt, code, expected, terminal) => {
      const { service, rpc, generate, stage } = worker(attempt);
      generate.mockRejectedValue({
        status: code === "expired_secret_key" ? 401 : 429,
        code,
        message: "private-provider-text",
      });
      rpc.mockResolvedValueOnce({ data: terminal ? "failed" : "queued", error: null });
      const processing = service.process(job, { ...metadata, deliveryCount: 9 });
      if (terminal) await processing;
      else await expect(processing).rejects.toMatchObject({ message: expected, retryable: true });
      expect(rpc).toHaveBeenNthCalledWith(
        2,
        "finish_ai_job_v2",
        expect.objectContaining({
          p_job: job,
          p_attempt: attempt,
          p_terminal: terminal,
          p_error_code: expected,
          p_generation: null,
          p_delivery_count: 9,
        }),
      );
      expect(JSON.stringify(rpc.mock.calls)).not.toContain("private-provider-text");
      expect(stage).not.toHaveBeenCalled();
    },
  );
  it.each([true, false])(
    "keeps an unanswered commit retryable (provider failed %s)",
    async (failed) => {
      const { service, rpc, generate, stage } = worker();
      if (failed) generate.mockRejectedValue({ status: 401, code: "expired_secret_key" });
      rpc
        .mockResolvedValueOnce({ data: false, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: "private storage details" } });
      await expect(service.process(job, metadata)).rejects.toMatchObject({ status: 503 });
      expect(generate).toHaveBeenCalledOnce();
      expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
      expect(stage).not.toHaveBeenCalled();
    },
  );
});
