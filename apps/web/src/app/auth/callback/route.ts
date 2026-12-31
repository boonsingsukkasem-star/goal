import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { returnPathCookie } from "@/lib/auth/return-path";
import {
  callbackCookieOptions,
  emailOwner,
  readIntent,
  resetOwnerCookie,
  withReturnPath,
} from "@/lib/auth/callback-intent";

function noStoreRedirect(url: URL) {
  const response = NextResponse.redirect(url);
  response.cookies.set(returnPathCookie, "", { ...callbackCookieOptions, maxAge: 0 });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
  response.headers.set("Expires", "0");
  response.headers.set("Pragma", "no-cache");
  return response;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const intent = readIntent(request.cookies.get(returnPathCookie)?.value);
  if (
    code &&
    params.getAll("code").length === 1 &&
    !params.has("error") &&
    !params.has("error_code")
  ) {
    const supabase = await createSupabaseServerClient();
    const result = await supabase.auth.exchangeCodeForSession(code).catch(() => null);
    const data = result?.data;
    if (!result?.error && data?.session && data.user) {
      // Supabase obtains the recovery marker from this browser's PKCE verifier.
      // Never let a callback query parameter switch a login into a reset.
      if ("redirectType" in data && data.redirectType === "recovery") {
        const next =
          intent?.kind === "recovery" &&
          data.user.email &&
          intent.owner === emailOwner(data.user.email)
            ? intent.next
            : "/account";
        const response = noStoreRedirect(
          new URL(withReturnPath("/login?mode=reset", next), request.url),
        );
        response.cookies.set(resetOwnerCookie, data.user.id, {
          ...callbackCookieOptions,
          path: "/login",
        });
        return response;
      }
      if (intent?.kind === "link") {
        return noStoreRedirect(
          new URL(
            intent.owner === data.user.id ? "/account?linked=1" : "/account?error=link",
            request.url,
          ),
        );
      }
      const next =
        intent?.kind === "oauth" ||
        (intent?.kind === "signup" && intent.owner === data.user.id) ||
        (intent?.kind === "resend" &&
          data.user.email &&
          intent.owner === emailOwner(data.user.email))
          ? intent.next
          : "/account";
      return noStoreRedirect(new URL(next, request.url));
    }
  }
  if (intent?.kind === "link") return noStoreRedirect(new URL("/account?error=link", request.url));
  const retry =
    intent?.kind === "recovery"
      ? "/login?error=callback&mode=forgot"
      : intent?.kind === "signup" || intent?.kind === "resend"
        ? "/login?error=callback&mode=resend"
        : "/login?error=callback";
  return noStoreRedirect(new URL(withReturnPath(retry, intent?.next ?? "/account"), request.url));
}
