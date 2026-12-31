"use client";

import { MatchFeedback } from "./match-feedback";

export default function MatchError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <MatchFeedback retry={retry} />;
}
