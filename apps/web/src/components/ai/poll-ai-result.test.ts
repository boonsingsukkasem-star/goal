import { afterEach, describe, expect, it, vi } from "vitest";

import { pollAiResult } from "./poll-ai-result";

describe("AI result polling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["completed", "failed"] as const)(
    "fetches a %s reservation immediately and then stops",
    async (status) => {
      vi.useFakeTimers();
      const read = vi.fn().mockResolvedValue({ status });
      const onResult = vi.fn();
      const timeout = vi.fn();
      pollAiResult(read, onResult, timeout);
      expect(read).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(181_000);
      expect(read).toHaveBeenCalledOnce();
      expect(onResult).toHaveBeenCalledWith({ status });
      expect(timeout).not.toHaveBeenCalled();
    },
  );

  it("retries transient errors and in-progress jobs until completion", async () => {
    vi.useFakeTimers();
    const read = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ status: "running" })
      .mockResolvedValueOnce({ status: "completed" });
    const onResult = vi.fn();
    pollAiResult(read, onResult, vi.fn());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(onResult).toHaveBeenCalledWith({ status: "completed" });
  });

  it("does not overlap reads and aborts an unresponsive request at the deadline", async () => {
    vi.useFakeTimers();
    const read = vi.fn((_signal: AbortSignal) => new Promise<{ status: "queued" }>(() => {}));
    const timeout = vi.fn();
    pollAiResult(read, vi.fn(), timeout);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(read).toHaveBeenCalledOnce();
    expect(read.mock.calls[0]?.[0].aborted).toBe(true);
    expect(timeout).toHaveBeenCalledOnce();
  });

  it("discards late responses after selecting a different entity", async () => {
    vi.useFakeTimers();
    const onResult = vi.fn();
    const timeout = vi.fn();
    const stop = pollAiResult(async () => ({ status: "completed" as const }), onResult, timeout);
    stop();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(onResult).not.toHaveBeenCalled();
    expect(timeout).not.toHaveBeenCalled();
  });
});
