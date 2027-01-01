import { boundedRead as memberRead } from "./bounded-read";

export { memberRead };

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
