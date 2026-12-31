import type { Href } from "expo-router";
import { makeRedirectUri } from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";

import { getSupabaseClient } from "./supabase";

void WebBrowser.maybeCompleteAuthSession();

export type BrowserProvider = "apple" | "facebook" | "google";

export const redirectTo = makeRedirectUri({ path: "auth/callback", scheme: "goal" });

// Android can deliver the same callback to both Expo Router and the browser session.
type BrowserFlow = { destination: Href; routed: boolean };
let browserFlow: BrowserFlow | undefined;
let pending:
  { code: string; result: Promise<boolean>; browser?: BrowserFlow; owner?: string } | undefined;

export function callbackOwner(code: string) {
  return pending?.code === code ? pending.owner : undefined;
}
export function browserDestination(code: string) {
  if (pending?.code !== code || !pending.browser) return undefined;
  pending.browser.routed = true;
  return pending.browser.destination;
}

export function exchangeCallback(code: string) {
  if (pending?.code === code) return pending.result;
  const client = getSupabaseClient();
  if (!client || !code) throw new Error("Missing authorization callback");
  const result = client.auth.exchangeCodeForSession(code).then(({ data, error }) => {
    if (error || !data.session) throw error ?? new Error("Session unavailable");
    if (pending?.result === result) pending.owner = data.session.user?.id;
    return "redirectType" in data && data.redirectType === "recovery";
  });
  pending = { code, result, browser: browserFlow };
  const clear = () => {
    if (pending?.result === result) pending = undefined;
  };
  // Only cache successful exchanges. A transient failure must be retryable immediately.
  void result.then(() => setTimeout(clear, 15_000), clear);
  return result;
}

export async function continueWithOAuth(
  provider: BrowserProvider,
  destination: Href = "/account",
): Promise<boolean> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Authentication is not configured");
  const { data, error } = await supabase.auth.signInWithOAuth({
    options: { redirectTo, skipBrowserRedirect: true },
    provider,
  });
  if (error || !data.url) throw error ?? new Error("OAuth URL is unavailable");
  const flow = { destination, routed: false };
  browserFlow = flow;
  try {
    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type !== "success") return false;
    const params = new URL(result.url).searchParams;
    const code = params.get("code");
    if (!code || params.has("error") || params.has("error_code"))
      throw new Error("Invalid OAuth callback");
    const recovering = await exchangeCallback(code);
    // When Router handled the link first it already owns navigation. A later
    // delivery uses the cached flow to dismiss to the same allowlisted route.
    return !recovering && !flow.routed;
  } finally {
    if (browserFlow === flow) browserFlow = undefined;
  }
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
