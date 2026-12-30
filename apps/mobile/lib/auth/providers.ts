import { useEffect, useState } from "react";

type Provider = "apple" | "facebook" | "google";
type Settings = {
  external?: Partial<Record<Provider | "email", boolean>>;
  disable_signup?: boolean;
};

export function useAuthSettings() {
  const [settings, setSettings] = useState<Settings>({});
  useEffect(() => {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) return;
    const controller = new AbortController();
    void fetch(new URL("/auth/v1/settings", url).href, {
      headers: { apikey: key },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const value = (await response.json()) as Settings;
        if (!controller.signal.aborted) setSettings(value);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return settings;
}
