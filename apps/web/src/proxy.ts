import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabasePublicEnvironment, hasSupabasePublicEnvironment } from "@/lib/supabase/env";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  if (!hasSupabasePublicEnvironment()) return response;
  const { key, url } = getSupabasePublicEnvironment();
  const supabase = createServerClient(url, key, {
    cookieOptions: {
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items, headers) => {
        items.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        items.forEach(({ name, options, value }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
      },
    },
  });
  // Only refresh cookies here. Protected pages and actions verify the user independently.
  await supabase.auth.getClaims().catch(() => {
    console.warn("Session refresh unavailable");
  });
  return response;
}

export const config = {
  matcher: [
    "/account/:path*",
    "/auth/:path*",
    "/community/:path*",
    "/compare/:path*",
    "/league/:path*",
    "/login",
    "/match/:path*",
    "/news/:path*",
    "/player/:path*",
    "/team/:path*",
  ],
};
