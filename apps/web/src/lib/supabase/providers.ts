import { getSupabasePublicEnvironment } from "./env";

const webProviders = ["facebook", "google"] as const;
export type WebProvider = (typeof webProviders)[number];

export async function getAuthProviders() {
  const { key, url } = getSupabasePublicEnvironment();
  try {
    const response = await fetch(new URL("/auth/v1/settings", url), {
      headers: { apikey: key },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) {
      const settings = await response.json();
      return {
        apple: settings?.external?.apple === true,
        providers: webProviders.filter((name) => settings?.external?.[name] === true),
      };
    }
  } catch {
    // Email auth is independent of the public OAuth discovery request.
  }
  return { apple: false, providers: [] as WebProvider[] };
}
