"use client";

import { useEffect, useState } from "react";

import { configureGoalBrowserApi } from "@/lib/api-browser";

export function useCommunityUser() {
  const [userId, setUserId] = useState<string | null>();
  useEffect(() => {
    const supabase = configureGoalBrowserApi({ optionalAuth: true });
    if (!supabase) {
      void Promise.resolve().then(() => setUserId(null));
      return;
    }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return userId;
}
