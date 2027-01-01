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
    let revision = 0;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      revision++;
      setUserId(session?.user.id ?? null);
    });
    // A server action in a different tab can change cookies without an auth event.
    const checkOwner = () => {
      const request = ++revision;
      void supabase.auth
        .getSession()
        .then(({ data, error }) => {
          if (request === revision && !error) setUserId(data.session?.user.id ?? null);
        })
        .catch(() => undefined);
    };
    window.addEventListener("focus", checkOwner);
    return () => {
      revision++;
      window.removeEventListener("focus", checkOwner);
      data.subscription.unsubscribe();
    };
  }, []);

  return userId;
}
