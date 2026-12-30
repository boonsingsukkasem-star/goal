import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { authReturnPath, returnPathCookie } from "@/lib/auth/return-path";

function noStoreRedirect(url: URL) {
  const response = NextResponse.redirect(url);
  response.cookies.set(returnPathCookie, "", { maxAge: 0, path: "/auth/callback" });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
  response.headers.set("Expires", "0");
  response.headers.set("Pragma", "no-cache");
  return response;
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const linked = request.nextUrl.searchParams.get("linked");
  const requestedNext = request.nextUrl.searchParams.get("next");
  const next =
    requestedNext === "/login?mode=reset"
      ? requestedNext
      : authReturnPath(request.cookies.get(returnPathCookie)?.value);
  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return noStoreRedirect(new URL(linked ? "/account?linked=1" : next, request.url));
    }
  }
  return noStoreRedirect(new URL("/login?error=callback", request.url));
}
