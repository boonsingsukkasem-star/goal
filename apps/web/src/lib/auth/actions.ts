"use server";

import { configureGoalApi, deleteMyAccount } from "@goal-app/api-client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthProviders } from "@/lib/supabase/providers";
import { authReturnPath, returnPathCookie } from "./return-path";
import {
  callbackCookieOptions,
  emailOwner,
  resetOwnerCookie,
  withReturnPath,
  type CallbackIntent,
} from "./callback-intent";

async function rememberReturnPath(intent: CallbackIntent) {
  const store = await cookies();
  store.set(returnPathCookie, JSON.stringify(intent), callbackCookieOptions);
}

function callbackUrl() {
  return new URL("/auth/callback", process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000");
}

function value(formData: FormData, key: string): string {
  const result = formData.get(key);
  if (typeof result !== "string") return "";
  return key === "password" || key === "passwordConfirmation" ? result : result.trim();
}

function loginError(
  code: string,
  mode?: "forgot" | "reset" | "signup" | "resend",
  next = "/account",
): never {
  const params = new URLSearchParams({ error: code });
  if (next !== "/account") params.set("next", next);
  if (mode) params.set("mode", mode);
  redirect(`/login?${params.toString()}`);
}

async function endSession(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  scope: "local" | "global",
  next = "/account",
) {
  const { error } = await supabase.auth.signOut({ scope }).catch(() => ({ error: true }));
  if (error) loginError(scope === "local" ? "sign-out" : "password-sign-out", undefined, next);
}

// Another tab can replace the session while a profile form is still on screen.
async function accountOwner(formData: FormData) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (user.id !== formData.get("owner")) redirect("/account?error=session-changed");
  return { supabase, user };
}

export async function signInWithPassword(formData: FormData): Promise<void> {
  const next = authReturnPath(formData.get("next"));
  const email = value(formData, "email");
  const password = value(formData, "password");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error?.code === "email_not_confirmed") loginError("email-not-confirmed", "resend", next);
  if (error) loginError("invalid-credentials", undefined, next);
  redirect(next);
}

export async function resendConfirmation(formData: FormData): Promise<void> {
  const email = value(formData, "email");
  const next = authReturnPath(formData.get("next"));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth
    .resend({
      type: "signup",
      email,
      options: { emailRedirectTo: callbackUrl().toString() },
    })
    .catch(() => ({ error: true }));
  if (error) loginError("resend-failed", "resend", next);
  await rememberReturnPath({ kind: "resend", owner: emailOwner(email), next });
  redirect(withReturnPath("/login?message=check-email", next));
}

export async function signUpWithPassword(formData: FormData): Promise<void> {
  const next = authReturnPath(formData.get("next"));
  const email = value(formData, "email");
  const password = value(formData, "password");
  const displayName = value(formData, "displayName");
  if (!displayName || displayName.length > 80) loginError("display-name", "signup", next);
  if (password.length < 8) loginError("password-length", "signup", next);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    options: { data: { display_name: displayName }, emailRedirectTo: callbackUrl().toString() },
    password,
  });
  if (error) loginError("signup-failed", "signup", next);
  if (data.session) redirect(next);
  await rememberReturnPath({ kind: "signup", owner: data.user?.id ?? "", next });
  redirect(`/login?message=check-email&next=${encodeURIComponent(next)}`);
}

export async function continueWithProvider(formData: FormData): Promise<void> {
  const next = authReturnPath(formData.get("next"));
  const provider = value(formData, "provider");
  if (provider !== "google" && provider !== "facebook")
    loginError("invalid-provider", undefined, next);
  if (!(await getAuthProviders()).providers.includes(provider))
    loginError("invalid-provider", undefined, next);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    options: {
      redirectTo: callbackUrl().toString(),
    },
    provider,
  });
  if (error || !data.url) loginError("oauth-start", undefined, next);
  await rememberReturnPath({ kind: "oauth", next });
  redirect(data.url);
}

export async function requestPasswordReset(formData: FormData): Promise<void> {
  const email = value(formData, "email");
  const next = authReturnPath(formData.get("next"));

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: callbackUrl().toString(),
  });
  if (error) loginError("reset-request", "forgot", next);
  await rememberReturnPath({ kind: "recovery", owner: emailOwner(email), next });
  redirect(withReturnPath("/login?message=reset-email", next));
}

export async function requestAccountPasswordReset(formData: FormData): Promise<void> {
  const { supabase, user } = await accountOwner(formData);
  if (!user.email) redirect("/account?error=reset-request");
  const { error } = await supabase.auth
    .resetPasswordForEmail(user.email, {
      redirectTo: callbackUrl().toString(),
    })
    .catch(() => ({ error: true }));
  if (error) redirect("/account?error=reset-request");
  await rememberReturnPath({ kind: "recovery", owner: emailOwner(user.email), next: "/account" });
  redirect("/account?reset=sent");
}

export async function updatePassword(formData: FormData): Promise<void> {
  const password = value(formData, "password");
  const next = authReturnPath(formData.get("next"));
  const confirmation = value(formData, "passwordConfirmation");
  if (password.length < 8) loginError("password-length", "reset", next);
  if (password !== confirmation) loginError("password-match", "reset", next);

  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  const store = await cookies();
  // Cookies can change while another tab still displays an older recovery form.
  if (
    !userData.user ||
    formData.get("resetOwner") !== userData.user.id ||
    store.get(resetOwnerCookie)?.value !== userData.user.id
  ) {
    loginError("reset-session", "forgot");
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) loginError("password-update", "reset", next);
  store.set(resetOwnerCookie, "", { ...callbackCookieOptions, path: "/login", maxAge: 0 });
  await endSession(supabase, "global", next);
  redirect(withReturnPath("/login?message=password-updated", next));
}

export async function linkProvider(formData: FormData): Promise<void> {
  const provider = value(formData, "provider");
  if (provider !== "google" && provider !== "facebook") redirect("/account?error=provider");
  if (!(await getAuthProviders()).providers.includes(provider)) redirect("/account?error=provider");
  const { supabase, user } = await accountOwner(formData);
  const { data, error } = await supabase.auth.linkIdentity({
    options: {
      redirectTo: callbackUrl().toString(),
    },
    provider,
  });
  if (error || !data.url) redirect("/account?error=link");
  await rememberReturnPath({ kind: "link", owner: user.id, next: "/account" });
  redirect(data.url);
}

export async function updateProfile(formData: FormData): Promise<void> {
  const displayName = value(formData, "displayName");
  const avatarUrl = value(formData, "avatarUrl");
  const locale = value(formData, "locale");
  const timezone = value(formData, "timezone");

  if (!displayName || displayName.length > 80) redirect("/account?error=profile");
  if (avatarUrl) {
    const url = URL.canParse(avatarUrl) ? new URL(avatarUrl) : null;
    if (!url || !avatarUrl.startsWith("https://") || url.username || url.password)
      redirect("/account?error=avatar");
  }
  if (locale !== "th-TH" && locale !== "en-US") redirect("/account?error=locale");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch {
    redirect("/account?error=timezone");
  }

  const { supabase, user } = await accountOwner(formData);
  const { error } = await supabase
    .from("profiles")
    .update({
      avatar_url: avatarUrl || null,
      display_name: displayName,
      locale,
      timezone,
    })
    .eq("user_id", user.id)
    .select("user_id")
    .single();
  if (error) redirect("/account?error=profile-save");

  revalidatePath("/account");
  redirect("/account?updated=1");
}

export async function signOut(formData: FormData): Promise<void> {
  const { supabase } = await accountOwner(formData);
  await endSession(supabase, "local");
  redirect("/");
}

export async function deleteAccount(formData: FormData): Promise<void> {
  if (value(formData, "confirmation") !== "DELETE") redirect("/account?error=confirmation");
  const { supabase, user } = await accountOwner(formData);
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) redirect("/login");
  if (sessionData.session.user.id !== user.id) redirect("/account?error=session-changed");

  configureGoalApi({
    baseUrl: process.env.GOAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000",
  });
  await deleteMyAccount(
    { confirmation: "DELETE" },
    { headers: { authorization: `Bearer ${sessionData.session.access_token}` } },
  ).catch(() => redirect("/account?error=delete"));
  await supabase.auth.signOut({ scope: "local" });
  redirect("/?account=deleted");
}
