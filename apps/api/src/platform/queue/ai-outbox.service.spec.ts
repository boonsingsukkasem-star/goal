import { UnauthorizedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import type { SupabaseAdminService } from "../../auth/supabase-admin.service";
import { AiOutboxService } from "./ai-outbox.service";
import type { VercelQueuePublisher } from "./vercel-queue.publisher";

const payload = {
  analysisId: "0198b135-d9d0-7000-8000-000000000002",
  correlationId: "0198b135-d9d0-7000-8000-000000000001",
  fixtureId: 42,
  generationId: "0198b135-d9d0-7000-8000-000000000003",
  language: "th",
  requestedAt: "2026-08-16T04:00:00.000Z",
  schemaVersion: 1,
  sourceUpdatedAt: "2026-08-16T04:00:00.000Z",
  type: "analyze-match",
};

function setup(publish: ReturnType<typeof vi.fn>, pending: unknown[] = []) {
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    if (name === "try_acquire_cron_lock") return { data: true, error: null };
    if (name === "get_pending_ai_outbox" || name === "get_due_ai_outbox_event") {
      const data = [
        ...pending,
        {
          event_key: "ai-analysis:event:v1",
          outbox_id: "0198b135-d9d0-7000-8000-000000000004",
          payload,
          publish_attempts: 0,
        },
      ];
      return {
        data:
          name === "get_due_ai_outbox_event"
            ? data.filter((row) => (row as Record<string, unknown>).event_key === args.p_event_key)
            : data.slice(0, Number(args.p_limit)),
        error: null,
      };
    }
    return { data: true, error: null };
  });
  const config = { get: () => "a-production-cron-secret" };
  const supabase = { getClient: () => ({ rpc }) } as unknown as SupabaseAdminService;
  const queue = { publish } as unknown as VercelQueuePublisher;
  return { rpc, service: new AiOutboxService(config as never, supabase, queue) };
}

describe("AiOutboxService", () => {
  it("recovers only the unpublished outbox event for the requested match generation", async () => {
    const publish = vi.fn().mockResolvedValue({ messageId: "published" });
    const eventKey = `ai-analysis:${payload.analysisId}:${payload.generationId}:v1`;
    const { service, rpc } = setup(publish, [
      ...Array.from({ length: 101 }, (_, i) => ({ event_key: `unrelated:${i}` })),
      { event_key: eventKey, outbox_id: payload.correlationId, publish_attempts: 1, payload },
    ]);
    await service.retryMatch(payload.analysisId, payload.generationId);
    expect(rpc).toHaveBeenCalledWith("get_due_ai_outbox_event", { p_event_key: eventKey });
    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(
      "ai-analysis",
      payload,
      expect.objectContaining({ idempotencyKey: eventKey }),
    );
  });
  it("retries only the exact requested comparison generation and acknowledges that row", async () => {
    const comparisonId = "0198b135-d9d0-7000-8000-000000000042";
    const generationId = "0198b135-d9d0-7000-8000-000000000043";
    const row = (id: string, generation: string) => ({
      event_key: `ai-comparison:${id}:${generation}:v1`,
      outbox_id: `${id}-${generation}`,
      publish_attempts: 1,
      payload: {
        ...payload,
        type: "compare-entities",
        entityType: "player",
        comparisonId: id,
        generationId: generation,
        leftId: 12,
        rightId: 34,
        sourceFingerprint: "a".repeat(32),
      },
    });
    const current = row(comparisonId, generationId);
    const publish = vi.fn().mockResolvedValue({ messageId: "queued" });
    const { rpc, service } = setup(publish, [
      row(comparisonId, payload.generationId),
      row(payload.analysisId, generationId),
      current,
    ]);
    await service.retryComparison(comparisonId, generationId);
    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(
      "ai-analysis",
      expect.objectContaining({
        type: "compare-entities",
        comparisonId,
        generationId,
      }),
      expect.objectContaining({ idempotencyKey: current.event_key }),
    );
    expect(rpc).toHaveBeenCalledWith("mark_ai_outbox_published", {
      p_message_id: "queued",
      p_outbox_id: current.outbox_id,
    });
  });

  it("does not take a write lock or publish when a comparison is already delivered", async () => {
    const publish = vi.fn();
    const { rpc, service } = setup(publish);
    await service.retryComparison(payload.analysisId, payload.generationId);
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(["get_due_ai_outbox_event"]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("publishes and acknowledges a durable outbox record", async () => {
    const publish = vi.fn().mockResolvedValue({ messageId: "queue-message" });
    const { rpc, service } = setup(publish);

    await expect(service.dispatchPending()).resolves.toEqual({
      attempted: 1,
      failed: 0,
      published: 1,
      skipped: false,
    });
    expect(publish).toHaveBeenCalledWith(
      "ai-analysis",
      expect.objectContaining({ generationId: payload.generationId }),
      expect.objectContaining({ idempotencyKey: "ai-analysis:event:v1" }),
    );
    expect(rpc).toHaveBeenCalledWith(
      "mark_ai_outbox_published",
      expect.objectContaining({ p_message_id: "queue-message" }),
    );
    expect(rpc).toHaveBeenLastCalledWith(
      "release_cron_lock",
      expect.objectContaining({ p_lock_key: "dispatcher:ai-outbox" }),
    );
  });

  it("keeps a failed publish pending with bounded backoff evidence", async () => {
    const { rpc, service } = setup(vi.fn().mockRejectedValue(new Error("private queue token")));

    await expect(service.dispatchPending()).resolves.toMatchObject({ failed: 1, published: 0 });
    expect(rpc).toHaveBeenCalledWith(
      "record_ai_outbox_publish_failure",
      expect.objectContaining({ p_error_message: "AI_QUEUE_PUBLISH_FAILED" }),
    );
    expect(rpc).not.toHaveBeenCalledWith("mark_ai_outbox_published", expect.anything());
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("private queue token");
  });

  it("protects the recovery Cron endpoint", async () => {
    const { service } = setup(vi.fn());
    await expect(service.dispatchCron("Bearer wrong")).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
