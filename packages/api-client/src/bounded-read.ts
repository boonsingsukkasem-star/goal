// Bound the whole read, including session lookup and response parsing.
// A timeout only cancels this request, not siblings using the same parent.
export async function boundedRead<T>(
  parent: AbortSignal | null | undefined,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (parent?.aborted) throw new Error("API read cancelled");
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 20_000);
  try {
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        "abort",
        () => reject(new Error(parent?.aborted ? "API read cancelled" : "API read timed out")),
        { once: true },
      );
    });
    return await Promise.race([read(controller.signal), cancelled]);
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener("abort", abort);
  }
}
