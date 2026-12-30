import { makeRedirectUri } from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";

import { getSupabaseClient } from "./supabase";

void WebBrowser.maybeCompleteAuthSession();

export type BrowserProvider = "apple" | "facebook" | "google";

export const redirectTo = makeRedirectUri({ path: "auth/callback", scheme: "goal" });

// Android can deliver the same callback to both Expo Router and the browser session.
let pending: { code: string; result: Promise<boolean> } | undefined;
export function exchangeCallback(code: string) {
  if (pending?.code === code) return pending.result;
  const client = getSupabaseClient();
  if (!client || !code) throw new Error("Missing authorization callback");
  const result = client.auth.exchangeCodeForSession(code).then(({ data, error }) => {
    if (error || !data.session) throw error ?? new Error("Session unavailable");
    return "redirectType" in data && data.redirectType === "recovery";
  });
  pending = { code, result };
  const clear = () => {
    if (pending?.result === result) pending = undefined;
  };
  // Only cache successful exchanges. A transient failure must be retryable immediately.
  void result.then(() => setTimeout(clear, 15_000), clear);
  return result;
}

export async function continueWithOAuth(provider: BrowserProvider): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Authentication is not configured");
  const { data, error } = await supabase.auth.signInWithOAuth({
    options: { redirectTo, skipBrowserRedirect: true },
    provider,
  });
  if (error || !data.url) throw error ?? new Error("OAuth URL is unavailable");
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== "success") return false;
  const code = new URL(result.url).searchParams.get("code");
  if (!code) throw new Error("OAuth callback did not include an authorization code");
  await exchangeCallback(code);
  return true;
}

export async function linkOAuthIdentity(provider: BrowserProvider): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Authentication is not configured");
  const { data, error } = await supabase.auth.linkIdentity({
    options: { redirectTo, skipBrowserRedirect: true },
    provider,
  });
  if (error || !data.url) throw error ?? new Error("Identity-link URL is unavailable");
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== "success") return false;
  const code = new URL(result.url).searchParams.get("code");
  if (!code) throw new Error("Identity callback did not include an authorization code");
  await exchangeCallback(code);
  return true;
}
