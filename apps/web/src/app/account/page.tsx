import { authNotice } from "@goal-app/config";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { accountRead } from "@/lib/auth/account-read";
import { goalApi } from "@/lib/api";
import { hasSupabasePublicEnvironment } from "@/lib/supabase/env";
import { getAuthProviders } from "@/lib/supabase/providers";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { AccountDashboard } from "./account-dashboard";

export const metadata: Metadata = {
  description: "จัดการโปรไฟล์ ทีมและนักเตะที่ติดตาม รวมถึงการแจ้งเตือนฟุตบอลของคุณ",
  title: "โปรไฟล์และการตั้งค่า",
};

function retryAccount(reason: string) {
  return (
    <main className="mx-auto max-w-lg px-5 py-16">
      <p role="alert">{authNotice(reason)}</p>
      <Link href="/account" prefetch={false} className="mt-5 block text-primary">
        ลองเข้าหน้าบัญชีอีกครั้ง
      </Link>
    </main>
  );
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; linked?: string; updated?: string; reset?: string }>;
}) {
  if (!hasSupabasePublicEnvironment()) redirect("/login");
  const params = await searchParams;
  const supabase = await createSupabaseServerClient();
  const { data: userData, reason } = await accountRead(supabase.auth.getUser());
  if (reason) return retryAccount(reason);
  if (!userData.user) redirect("/login");

  const { data: sessionData, reason: sessionError } = await accountRead(supabase.auth.getSession());
  if (sessionError) return retryAccount(sessionError);
  if (sessionData.session?.user.id !== userData.user.id) return retryAccount("auth-unavailable");
  const [response, authProviders] = await Promise.all([
    goalApi()
      .getMyProfile({
        signal: AbortSignal.timeout(8_000),
        headers: { authorization: `Bearer ${sessionData.session.access_token}` },
      })
      .catch(() => null),
    getAuthProviders().catch(() => ({ providers: [], email: true })),
  ]);
  const apiProfile = response?.id === userData.user.id ? response : null;
  const profile = apiProfile
    ? null
    : await supabase
        .from("profiles")
        .select("avatar_url,created_at,display_name,locale,timezone")
        .eq("user_id", userData.user.id)
        .abortSignal(AbortSignal.timeout(3_000))
        .single()
        .then(
          ({ data }) => data,
          () => null,
        );
  const providers = (userData.user.app_metadata.providers as string[] | undefined) ?? [];
  const metadata = userData.user.user_metadata as Record<string, unknown>;
  const metadataName = [metadata.display_name, metadata.full_name, metadata.name].find(
    (candidate): candidate is string =>
      typeof candidate === "string" && candidate.trim().length > 0,
  );
  const metadataAvatar = [metadata.avatar_url, metadata.picture].find(
    (candidate): candidate is string =>
      typeof candidate === "string" && candidate.startsWith("https://"),
  );

  return (
    <AccountDashboard
      key={userData.user.id}
      enabledProviders={authProviders.providers}
      emailEnabled={authProviders.email}
      profileAvailable={Boolean(apiProfile || profile)}
      feedback={{
        error: params.error,
        linked: params.linked === "1",
        updated: params.updated === "1",
        reset: params.reset === "sent",
      }}
      user={{
        id: userData.user.id,
        avatarUrl: apiProfile
          ? apiProfile.avatarUrl
          : profile
            ? profile.avatar_url
            : (metadataAvatar ?? null),
        createdAt: apiProfile?.createdAt ?? profile?.created_at ?? userData.user.created_at,
        displayName: apiProfile
          ? apiProfile.displayName
          : profile
            ? profile.display_name
            : (metadataName ?? null),
        email: apiProfile?.email ?? userData.user.email ?? "",
        locale: apiProfile?.locale ?? profile?.locale ?? "th-TH",
        providers: apiProfile?.providers ?? providers,
        timezone: apiProfile?.timezone ?? profile?.timezone ?? "Asia/Bangkok",
      }}
    />
  );
}
