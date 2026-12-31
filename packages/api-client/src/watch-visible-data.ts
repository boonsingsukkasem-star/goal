// Callers own initial loading. Pause polling and discard late results while hidden.
export function watchVisibleData<T>(
  active: boolean,
  request: (signal: AbortSignal) => Promise<T>,
  onPage: (page: T) => void,
  onFailure: () => void,
  intervalMs: number,
) {
  let pending: AbortController | undefined;
  let stopped = false;
  let queued = false;
  async function refresh() {
    if (!active || stopped) return;
    if (pending) {
      queued = true;
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => {
      if (pending !== controller) return;
      cancel();
      onFailure();
    }, 20000);
    controller.signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    try {
      const page = await request(controller.signal);
      if (!controller.signal.aborted) onPage(page);
    } catch {
      if (!controller.signal.aborted) onFailure();
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = undefined;
        if (queued) {
          queued = false;
          void refresh();
        }
      }
    }
  }
  function cancel() {
    queued = false;
    pending?.abort();
    pending = undefined;
  }
  const timer = setInterval(() => {
    if (!pending) void refresh();
  }, intervalMs);
  return {
    refresh,
    setActive(next: boolean) {
      if (active === next || stopped) return;
      active = next;
      if (active) void refresh();
      else cancel();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      cancel();
    },
  };
}
