import { randomUUID } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";
import type { SupabaseAdminService } from "../auth/supabase-admin.service";
import type { VercelQueuePublisher } from "../platform/queue/vercel-queue.publisher";

export async function claimCalendarDays(
  admin: SupabaseAdminService,
  candidates: string[],
  limit: number,
): Promise<string[]> {
  if (!candidates.length) return [];
  const { data, error } = await admin
    .getClient()
    .rpc("claim_football_calendar_days", { p_candidates: candidates, p_limit: limit });
  if (error || !Array.isArray(data))
    throw new ServiceUnavailableException("Calendar scheduling unavailable");
  return data;
}

export function publishCalendarDay(queue: VercelQueuePublisher, date: string, now: Date) {
  const requestedAt = now.toISOString();
  return queue.publish(
    "football-sync",
    {
      correlationId: randomUUID(),
      date,
      page: 1,
      requestedAt,
      schemaVersion: 2,
      type: "sync-fixture-page",
    },
    {
      idempotencyKey: `api-football:calendar:${date}:${requestedAt.slice(0, 10)}`,
      retentionSeconds: 86400,
    },
  );
}
