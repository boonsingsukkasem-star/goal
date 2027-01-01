import { ApiRequestError } from "./fetcher";
import { boundedRead as memberRead } from "./bounded-read";

export { memberRead };

export class MemberChangedError extends Error {}

export function isSessionError(error: unknown) {
  return (
    error instanceof MemberChangedError ||
    (error instanceof ApiRequestError && (error.status === 401 || error.status === 403))
  );
}

// Resolve the session once and pin its bearer token to the action. A second
// lookup by the fetcher could otherwise pick up a different signed-in member.
export async function memberRequest(
  owner: string | null | undefined,
  client: {
    auth: {
      getSession(): Promise<{
        data: { session: { user: { id: string }; access_token: string } | null };
        error: unknown;
      }>;
    };
  } | null,
  signal?: AbortSignal,
) {
  if (!client || !owner) throw new MemberChangedError("No active member");
  const {
    data: { session },
    error,
  } = await memberRead(signal, () => client.auth.getSession());
  if (error) throw error;
  if (!session?.access_token || session.user.id !== owner)
    throw new MemberChangedError("Member changed");
  return {
    headers: { authorization: `Bearer ${session.access_token}` },
    ...(signal && { signal }),
  };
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
