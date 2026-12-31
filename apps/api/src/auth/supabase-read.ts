import { Logger } from "@nestjs/common";
import { setTimeout as delay } from "node:timers/promises";

const logger = new Logger("SupabaseRead");

// Older PostgREST releases can reject a newly issued gateway JWT due to clock skew.
// Only repeat these service-key reads. Never replay a write or a user's auth request.
export async function readWithJwtRetry<
  T extends { status: number; error: { code: string } | null },
>(operation: "football_catalog" | "get_trending_news_ids", read: () => PromiseLike<T>): Promise<T> {
  const first = await read();
  if (first.status !== 401 || first.error?.code !== "PGRST303") return first;

  await delay(250);
  const second = await read();
  logger.warn({
    event: "supabase_read_retried",
    operation,
    code: first.error.code,
    status: second.status,
    recovered: !second.error,
  });
  return second;
}
