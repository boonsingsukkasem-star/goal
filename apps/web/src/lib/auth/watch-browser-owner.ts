"use client";

import type { AuthChangeEvent, Session, SupabaseClient } from "@supabase/supabase-js";

export function watchBrowserOwner(
  supabase: SupabaseClient,
  notify: (event: AuthChangeEvent | "FOCUS", session: Session | null) => void,
) {
  let owner: string | null | undefined;
  let revision = 0;
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    revision++;
    owner = session?.user.id ?? null;
    notify(event, session);
  });
  // A server action in a different tab can change cookies without an auth event.
  const checkOwner = () => {
    const request = ++revision;
    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (request !== revision || error) return;
        const next = data.session?.user.id ?? null;
        if (next !== owner) {
          owner = next;
          notify("FOCUS", data.session);
        }
      })
      .catch(() => undefined);
  };
  window.addEventListener("focus", checkOwner);
  return () => {
    revision++;
    window.removeEventListener("focus", checkOwner);
    data.subscription.unsubscribe();
  };
}
