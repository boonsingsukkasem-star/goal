// A slow session lookup can outlive fetch's signal. Bound the whole read,
// and cancel only this request when a sibling section is still usable.
export async function memberRead<T>(
  parent: AbortSignal,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (parent.aborted) throw new Error("Member read cancelled");
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 20_000);
  try {
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        "abort",
        () => reject(new Error(parent.aborted ? "Member read cancelled" : "Member read timed out")),
        { once: true },
      );
    });
    return await Promise.race([read(controller.signal), cancelled]);
  } finally {
    clearTimeout(timeout);
    parent.removeEventListener("abort", abort);
  }
}

export const communitySections = [
  "favorites",
  "follows",
  "feed",
  "preferences",
  "history",
] as const;
export type CommunitySection = (typeof communitySections)[number];

// Publish each section independently. Ignore a stale read if the user saved
// a newer value or a subsequent dashboard load replaced this request.
export function loadMemberSection<K extends string, T>(
  parent: AbortSignal,
  section: K,
  read: (signal: AbortSignal) => Promise<T>,
  apply: (result: T) => void,
  settled: (section: K, failed: boolean) => void,
  current: () => boolean = () => true,
) {
  return memberRead(parent, read).then(
    (value) => {
      if (parent.aborted || !current()) return;
      apply(value);
      settled(section, false);
    },
    () => {
      if (!parent.aborted && current()) settled(section, true);
    },
  );
}
