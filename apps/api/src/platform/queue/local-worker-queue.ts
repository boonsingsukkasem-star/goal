import { randomUUID } from "node:crypto";

import type { QueueJobData, QueueName } from "@goal-app/jobs";
import { sanitizeAiJobError } from "../../ai/ai-job-error";
import { writeStructuredLog } from "../../common/http/structured-log";

type Metadata = { deliveryCount: number; messageId: string; topicName: QueueName };
export type LocalWorkers = {
  [Topic in QueueName]: {
    process(payload: QueueJobData[Topic], metadata: Metadata): Promise<void>;
    // FootballSyncService owns its processing ledger and dead letters internally.
    recordDeadLetter?(payload: unknown, metadata: Metadata, error: unknown): Promise<void>;
  };
};

type Options = { idempotencyKey: string; delaySeconds?: number; retentionSeconds: number };
type Task = () => Promise<void>;

// Development only. Messages and deduplication keys live for the lifetime of the
// Nest process. The same application services still use the hosted database.
export class LocalWorkerQueue {
  private readonly accepted = new Map<string, { expires: number; messageId: string }>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly ready: Task[] = [];
  private readonly running = new Set<Promise<void>>();
  private closed = false;

  constructor(private readonly workers: LocalWorkers) {}

  send<Name extends QueueName>(topic: Name, payload: QueueJobData[Name], options: Options) {
    if (this.closed) throw new Error("Local workers are shutting down");
    const now = Date.now();
    for (const [key, entry] of this.accepted) {
      if (entry.expires <= now) this.accepted.delete(key);
    }
    const key = `${topic}:${options.idempotencyKey}`;
    const existing = this.accepted.get(key);
    if (existing) return { messageId: existing.messageId };

    const messageId = randomUUID();
    const expires = now + options.retentionSeconds * 1000;
    this.accepted.set(key, { messageId, expires });
    const worker = this.workers[topic];
    const deliver = async (deliveryCount: number) => {
      const metadata = { messageId, topicName: topic, deliveryCount };
      if (Date.now() > expires) {
        writeStructuredLog("warn", "LocalQueue", { event: "job_expired", ...metadata });
        return;
      }
      try {
        await worker.process(payload, metadata);
        writeStructuredLog("info", "LocalQueue", { event: "job_processed", ...metadata });
      } catch (cause) {
        const ai = topic === "news-ingestion" || topic === "ai-analysis";
        const failure = ai ? sanitizeAiJobError(cause) : null;
        const delay = retryDelay(topic, deliveryCount, cause);
        if (
          failure?.retryable !== false &&
          (topic === "news-ingestion" || deliveryCount < 8) &&
          Date.now() + delay * 1000 < expires
        ) {
          writeStructuredLog("warn", "LocalQueue", {
            event: "job_retry",
            ...metadata,
            afterSeconds: delay,
          });
          this.schedule(() => deliver(deliveryCount + 1), delay);
          return;
        }
        try {
          if (!worker.recordDeadLetter || (topic === "news-ingestion" && failure?.retryable)) {
            writeStructuredLog("error", "LocalQueue", { event: "job_unacknowledged", ...metadata });
            return;
          }
          await worker.recordDeadLetter(
            payload,
            metadata,
            failure ?? new Error("NOTIFICATION_JOB_FAILED"),
          );
          writeStructuredLog("warn", "LocalQueue", { event: "job_dead_lettered", ...metadata });
        } catch {
          writeStructuredLog("error", "LocalQueue", {
            event: "job_dead_letter_failed",
            ...metadata,
          });
        }
      }
    };
    this.schedule(() => deliver(1), options.delaySeconds ?? 0);
    writeStructuredLog("info", "LocalQueue", { event: "job_queued", messageId, topicName: topic });
    return { messageId };
  }

  private schedule(task: Task, delay: number) {
    if (this.closed) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.ready.push(task);
      this.drain();
    }, delay * 1000);
    timer.unref();
    this.timers.add(timer);
  }

  private drain() {
    while (!this.closed && this.running.size < 2 && this.ready.length) {
      const task = this.ready.shift()!;
      const running = task().finally(() => {
        this.running.delete(running);
        this.drain();
      });
      this.running.add(running);
    }
  }

  async close() {
    this.closed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.ready.length = 0;
    this.accepted.clear();
    await Promise.allSettled(this.running);
  }
}

function retryDelay(topic: QueueName, count: number, cause: unknown) {
  if (
    topic === "football-sync" &&
    cause &&
    typeof cause === "object" &&
    "retryAfterSeconds" in cause
  ) {
    const seconds = cause.retryAfterSeconds;
    if (typeof seconds === "number" && seconds > 0) return Math.min(seconds, 900);
  }
  return topic === "news-ingestion"
    ? Math.min(1800, 2 ** count * 30)
    : Math.min(900, 2 ** count * 15);
}
