type Job = { status: "queued" | "running" | "completed" | "failed" | null };

export const aiUnavailable = "บริการ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง";

// A reservation can refer to a previously completed job. Always fetch its result
// at least once, and never start another request while a read is in flight.
export function pollAiResult<T extends Job>(
  read: (signal: AbortSignal) => Promise<T>,
  onResult: (job: T) => void,
  onTimeout: () => void,
  shouldStopOnError?: (error: unknown) => boolean,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = setTimeout(() => {
    stop();
    onTimeout();
  }, 180_000);

  function stop() {
    controller.abort();
    clearTimeout(timer);
    clearTimeout(deadline);
  }

  async function poll() {
    let job: T | undefined;
    try {
      job = await read(signal);
    } catch (error) {
      if (!signal.aborted && shouldStopOnError?.(error)) {
        stop();
        return;
      }
      // A transient read failure does not mean the queued work failed.
    }
    if (signal.aborted) return;
    // A successful match lookup can explicitly report there is no job yet.
    if (job && (job.status === null || job.status === "completed" || job.status === "failed")) {
      stop();
      onResult(job);
      return;
    }
    timer = setTimeout(poll, 5_000);
  }

  void poll();
  return stop;
}
