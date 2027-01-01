"use client";

import { useEffect, useState } from "react";

import { watchBrowserOwner } from "@/lib/auth/watch-browser-owner";
import { configureGoalBrowserApi } from "@/lib/api-browser";

export function useCommunityUser() {
  const [userId, setUserId] = useState<string | null>();
  useEffect(() => {
    const supabase = configureGoalBrowserApi({ optionalAuth: true });
    if (!supabase) {
      void Promise.resolve().then(() => setUserId(null));
      return;
    }
    return watchBrowserOwner(supabase, (_event, session) => setUserId(session?.user.id ?? null));
  }, []);

  return userId;
}
