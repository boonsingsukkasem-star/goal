import { authNotice, authNoticeCode } from "@goal-app/config";
import { AppleMac, Facebook, Google, Lock as LockKeyhole, ShieldCheck } from "iconoir-react";
import type { Metadata } from "next";
import Image from "next/image";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthSubmitButton } from "@/components/auth/auth-submit-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  continueWithProvider,
  requestPasswordReset,
  resendConfirmation,
  signInWithPassword,
  signUpWithPassword,
  updatePassword,
} from "@/lib/auth/actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasSupabasePublicEnvironment } from "@/lib/supabase/env";
import { getAuthProviders, type WebProvider } from "@/lib/supabase/providers";
import { authReturnPath } from "@/lib/auth/return-path";
import { resetOwnerCookie, withReturnPath } from "@/lib/auth/callback-intent";
import { signOutWarning } from "@/lib/auth/sign-out-warning";

export const metadata: Metadata = {
  description: "เข้าสู่ระบบ Goal เพื่อบันทึกทีมโปรด ติดตามแมตช์ และรับการวิเคราะห์ฟุตบอล",
  title: "เข้าสู่ระบบ",
};

type LoginMode = "forgot" | "reset" | "resend" | "signin" | "signup";

function loginCopy(en: boolean) {
  const errorMessages: Record<string, string> = {
    callback: en
      ? "This sign-in link is invalid or expired. Please try again."
      : "ลิงก์เข้าสู่ระบบไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่",
    "display-name": en
      ? "Enter a display name of up to 80 characters."
      : "กรุณากรอกชื่อที่แสดงไม่เกิน 80 ตัวอักษร",
    "email-not-confirmed": en
      ? "Confirm your email before signing in. Use the original link or request a new one."
      : "กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ โดยเปิดลิงก์เดิมหรือขอลิงก์ใหม่",
    "resend-failed": en
      ? "Could not send a confirmation link. Check your address and try again later."
      : "ส่งลิงก์ยืนยันไม่ได้ กรุณาตรวจสอบอีเมลแล้วลองอีกครั้งในภายหลัง",
    "invalid-provider": en ? "This sign-in method is unavailable." : "ช่องทางเข้าสู่ระบบไม่ถูกต้อง",
    "oauth-start": en
      ? "Could not start sign-in with this provider."
      : "ไม่สามารถเริ่มการเข้าสู่ระบบด้วยบัญชีภายนอกได้",
    "password-length": en
      ? "Use at least 8 characters for your password."
      : "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร",
    "password-match": en ? "The passwords do not match." : "รหัสผ่านทั้งสองช่องไม่ตรงกัน",
    "password-update": en
      ? "Could not change your password. Request a new link."
      : "เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาขอลิงก์ใหม่",
    "reset-request": en
      ? "Could not send a password reset email. Please try again."
      : "ส่งอีเมลรีเซ็ตรหัสผ่านไม่สำเร็จ กรุณาลองอีกครั้ง",
    "reset-session": en
      ? "This password reset link has expired. Request a new link."
      : "ลิงก์รีเซ็ตรหัสผ่านหมดอายุ กรุณาขอลิงก์ใหม่",
    "signup-failed": en
      ? "Could not create an account. Check your details and try again."
      : "สร้างบัญชีไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง",
  };

  const messageContent: Record<string, { body: string; title: string }> = {
    "check-email": {
      body: en
        ? "If your account needs confirmation, open the link in your email in this browser."
        : "หากบัญชียังไม่ได้ยืนยัน โปรดเปิดลิงก์ยืนยันในอีเมลด้วยเบราว์เซอร์นี้",
      title: en ? "Check your email" : "ตรวจสอบอีเมลของคุณ",
    },
    "password-updated": {
      body: en ? "Sign in with your new password." : "ใช้รหัสผ่านใหม่เพื่อเข้าสู่ระบบได้ทันที",
      title: en ? "Password updated" : "เปลี่ยนรหัสผ่านแล้ว",
    },
    "reset-email": {
      body: en
        ? "If this email belongs to an account, open the reset link in this browser to choose a new password."
        : "หากอีเมลนี้มีบัญชีอยู่ ให้เปิดลิงก์ในอีเมลด้วยเบราว์เซอร์นี้เพื่อตั้งรหัสผ่านใหม่",
      title: en ? "Check your email" : "ตรวจสอบอีเมลของคุณ",
    },
  };

  const headings: Record<LoginMode, string> = {
    signin: en ? "Sign In To Goal" : "เข้าสู่ระบบ Goal",
    signup: en ? "Create Your Account" : "สร้างบัญชี Goal",
    resend: en ? "Confirm Your Email" : "ยืนยันอีเมล",
    forgot: en ? "Reset Your Password" : "ลืมรหัสผ่าน",
    reset: en ? "Set New Password" : "ตั้งรหัสผ่านใหม่",
  };
  const descriptions: Record<LoginMode, string> = {
    signin: en
      ? "Sign in to see your personalized football dashboard."
      : "เข้าสู่หน้าฟุตบอลส่วนตัวของคุณ",
    signup: en
      ? "Follow your favorite teams, players and leagues."
      : "สร้างพื้นที่ฟุตบอลที่ตรงกับทีม นักเตะ และลีกที่คุณติดตาม",
    resend: en
      ? "Enter the email you signed up with and open the new link in this browser."
      : "กรอกอีเมลที่ใช้สมัคร แล้วเปิดลิงก์ใหม่ด้วยเบราว์เซอร์นี้",
    forgot: en
      ? "Enter your account email to request a password reset link."
      : "กรอกอีเมลที่ใช้สมัคร แล้วเราจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่",
    reset: en
      ? "Choose a new password with at least 8 characters."
      : "ตั้งรหัสผ่านใหม่ที่มีอย่างน้อย 8 ตัวอักษร",
  };
  return { errorMessages, messageContent, headings, descriptions };
}

function SocialAuth({ enabled, en, next }: { en: boolean; enabled: WebProvider[]; next: string }) {
  const providers = [
    {
      icon: Facebook,
      label: en ? "Continue with Facebook" : "เข้าสู่ระบบด้วย Facebook",
      provider: "facebook",
    },
    {
      icon: Google,
      label: en ? "Continue with Google" : "เข้าสู่ระบบด้วย Google",
      provider: "google",
    },
  ] as const;

  return (
    <div className="space-y-3">
      {providers
        .filter((item) => enabled.includes(item.provider))
        .map((item) => (
          <form action={continueWithProvider} key={item.provider}>
            <input name="next" type="hidden" value={next} />
            <input name="provider" type="hidden" value={item.provider} />
            <AuthSubmitButton
              className="h-12 w-full normal-case"
              pendingLabel={en ? "Connecting..." : "กำลังเชื่อมต่อ…"}
              variant="outline"
            >
              <span className="relative flex w-full items-center justify-center">
                <span
                  aria-hidden="true"
                  className="absolute left-0 flex size-6 items-center justify-center sm:left-[20%]"
                >
                  <item.icon className="size-5" strokeWidth={1.8} />
                </span>
                <span className="text-center font-label text-xs font-bold tracking-[0.1em] uppercase">
                  {item.label}
                </span>
              </span>
            </AuthSubmitButton>
          </form>
        ))}
    </div>
  );
}

function AuthInput({
  autoComplete,
  autoFocus,
  label,
  minLength,
  name,
  placeholder,
  type,
}: {
  autoComplete: string;
  autoFocus?: boolean;
  label: string;
  minLength?: number;
  name: string;
  placeholder: string;
  type: "email" | "password" | "text";
}) {
  return (
    <Field>
      <FieldLabel className="text-muted-foreground" htmlFor={`auth-${name}`}>
        {label}
      </FieldLabel>
      <Input
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        className="h-12 border-0 border-b-2 border-border bg-[#1a1b1f] px-4 text-base focus-visible:ring-0"
        id={`auth-${name}`}
        maxLength={type === "text" ? 80 : undefined}
        minLength={minLength}
        name={name}
        placeholder={placeholder}
        required
        type={type}
      />
    </Field>
  );
}

function modeFrom(value?: string): LoginMode {
  if (value === "signup" || value === "forgot" || value === "reset" || value === "resend")
    return value;
  return "signin";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string; mode?: string; next?: string }>;
}) {
  const params = await searchParams;
  const requestedMode = modeFrom(params.mode);
  const next = authReturnPath(params.next);
  const query = new URL(next, "https://goal.invalid").searchParams;
  const en = (query.get("language") ?? query.get("newsLanguage")) === "en";
  const lang = en ? "en" : "th";
  const { errorMessages, messageContent, headings, descriptions } = loginCopy(en);
  if (!hasSupabasePublicEnvironment()) {
    return (
      <main lang={lang} className="mx-auto max-w-lg px-5 py-16">
        <h1 className="text-2xl font-bold">
          {en ? "Sign-in is currently unavailable" : "ยังเข้าสู่ระบบไม่ได้ในขณะนี้"}
        </h1>
        <Link className="mt-5 block text-primary" href="/">
          {en ? "Back to scores" : "กลับไปดูผลการแข่งขัน"}
        </Link>
      </main>
    );
  }
  const resetOwner =
    requestedMode === "reset" ? (await cookies()).get(resetOwnerCookie)?.value : undefined;
  const social = requestedMode !== "reset" ? getAuthProviders() : null;
  const logoutWarning = signOutWarning(params.error, en);
  const supabase = await createSupabaseServerClient();
  const { data, error: sessionError } = await supabase.auth
    .getUser()
    .catch(() => ({ data: { user: null }, error: { status: 0 } }));
  if (requestedMode === "reset") {
    const reason = authNoticeCode(sessionError);
    if (reason === "auth-unavailable" || reason === "auth-rate-limit") {
      return (
        <main lang={lang} className="mx-auto max-w-lg px-5 py-16">
          <h1 className="text-2xl font-bold">{authNotice(reason, en)}</h1>
          <Link
            className="mt-5 block text-primary"
            href={withReturnPath("/login?mode=reset", next)}
          >
            {en ? "Check the link again" : "ตรวจสอบลิงก์อีกครั้ง"}
          </Link>
        </main>
      );
    }
    // The recovery cookie can outlive its session or a change of account in another tab.
    if (!resetOwner || data.user?.id !== resetOwner)
      redirect(
        withReturnPath("/login?error=reset-session&mode=forgot", data.user ? "/account" : next),
      );
  } else {
    if (data.user && requestedMode === "forgot" && params.error === "reset-session") {
      return (
        <main lang={lang} className="mx-auto max-w-lg px-5 py-16">
          <h1 className="text-2xl font-bold">
            {en
              ? "This reset link does not match the current account."
              : "ลิงก์ตั้งรหัสผ่านนี้ใช้กับบัญชีที่เปิดอยู่ไม่ได้"}
          </h1>
          <p className="mt-3">
            {en ? "Sign out before requesting a new link." : "กรุณาออกจากระบบก่อนขอลิงก์ใหม่"}
          </p>
          <Link className="mt-5 block text-primary" href="/account">
            {en ? "Go to my account" : "ไปที่บัญชีของฉัน"}
          </Link>
        </main>
      );
    }
    if (data.user && params.error === "callback") redirect("/account?error=callback");
    if (data.user) redirect(logoutWarning ? `/account?error=${params.error}` : next);
  }
  const auth = await social;
  const mode =
    auth && (!auth.email || (requestedMode === "signup" && !auth.signup))
      ? "signin"
      : requestedMode;
  const emailEnabled = auth?.email !== false;
  const error =
    logoutWarning ??
    authNotice(params.error, en) ??
    (params.error
      ? typeof params.error === "string" && Object.hasOwn(errorMessages, params.error)
        ? errorMessages[params.error]
        : en
          ? "Something went wrong. Please try again."
          : "ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง"
      : null);
  const message =
    typeof params.message === "string" && Object.hasOwn(messageContent, params.message)
      ? messageContent[params.message]
      : undefined;
  const signupLabel = en ? "Create Account" : "สมัครสมาชิก";
  const signinLabel = en ? "Sign In" : "เข้าสู่ระบบ";
  const creating = en ? "Creating..." : "กำลังสร้างบัญชี…";
  const signingIn = en ? "Signing in..." : "กำลังเข้าสู่ระบบ…";
  const resendLabel = en ? "Resend confirmation email" : "ส่งลิงก์ยืนยันอีเมลอีกครั้ง";

  return (
    <main
      lang={lang}
      className="goal-auth-shell flex min-h-[calc(100vh-4rem)] flex-col bg-background text-foreground"
    >
      <div className="flex flex-1 flex-col md:flex-row">
        <section className="relative hidden overflow-hidden border-r border-border md:block md:w-1/2 lg:w-3/5">
          <Image
            alt=""
            aria-hidden="true"
            className="object-cover object-center"
            fill
            priority
            src="/images/auth-player-tunnel-sharp-4k-v15.jpg"
            unoptimized
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-[58%] bg-gradient-to-r from-black/45 via-black/15 to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-black/50 via-black/10 to-transparent"
          />
          <div className="absolute inset-x-0 bottom-0 z-10 p-8 lg:p-14">
            <p className="font-label text-xs font-bold tracking-[0.18em] text-primary uppercase">
              {en ? "Football intelligence, live" : "ติดตามฟุตบอลสด"}
            </p>
            <h1
              lang="en"
              className="mt-3 font-headline text-7xl leading-[0.9] uppercase lg:text-8xl"
            >
              Own The
              <br />
              <span className="text-primary">Pitch.</span>
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-7 text-white/75">
              {en
                ? "Follow live scores and explore AI match analysis and tactics."
                : "ติดตามผลบอลสด ดูบทวิเคราะห์การแข่งขันและแผนการเล่นด้วย AI"}
            </p>
          </div>
        </section>

        <section className="flex w-full flex-1 items-center justify-center bg-background px-4 py-10 md:w-1/2 md:px-8 lg:w-2/5">
          <div className="w-full max-w-md">
            <div className="text-center md:text-left">
              <p className="flex items-center justify-center gap-2 font-label text-xs font-bold tracking-[0.16em] text-primary uppercase md:justify-start">
                <ShieldCheck className="size-4" /> {en ? "Goal member access" : "สมาชิก Goal"}
              </p>
              <h2 className="mt-2 font-headline text-4xl leading-tight uppercase sm:text-5xl">
                {headings[mode]}
              </h2>
              <p className="mt-2 leading-6 text-muted-foreground">{descriptions[mode]}</p>
            </div>

            {error && (
              <Alert className="mt-6" variant="destructive">
                <LockKeyhole />
                <AlertTitle>
                  {en ? "Authentication error" : "เกิดข้อผิดพลาดเกี่ยวกับบัญชี"}
                </AlertTitle>
                <AlertDescription className="text-current">{error}</AlertDescription>
              </Alert>
            )}
            {message && (
              <Alert className="mt-6" role="status" variant="success">
                <ShieldCheck />
                <AlertTitle className="text-primary">{message.title}</AlertTitle>
                <AlertDescription>{message.body}</AlertDescription>
              </Alert>
            )}

            {auth && (mode === "signin" || mode === "signup") && auth.providers.length > 0 && (
              <>
                <div className="mt-8">
                  <SocialAuth en={en} enabled={auth.providers} next={next} />
                </div>
                {emailEnabled && (
                  <div className="my-6 flex items-center gap-4">
                    <Separator className="flex-1" />
                    <span className="font-label text-[0.65rem] font-bold tracking-[0.12em] text-muted-foreground">
                      {en ? "OR" : "หรือ"}
                    </span>
                    <Separator className="flex-1" />
                  </div>
                )}
              </>
            )}

            {!emailEnabled ? (
              auth?.providers.length === 0 && (
                <div className="mt-6 space-y-4">
                  <p role="status">
                    {en
                      ? "Web sign-in is currently unavailable."
                      : "ยังเข้าสู่ระบบบนเว็บไม่ได้ในขณะนี้"}
                  </p>
                  <Link href="/" className="text-primary hover:underline">
                    {en ? "Back to scores" : "กลับไปดูผลการแข่งขัน"}
                  </Link>
                </div>
              )
            ) : mode === "forgot" || mode === "resend" ? (
              <form
                action={mode === "resend" ? resendConfirmation : requestPasswordReset}
                className="mt-8 space-y-6"
              >
                <input name="next" type="hidden" value={next} />
                <AuthInput
                  autoComplete="email"
                  autoFocus
                  label={en ? "Email Address" : "อีเมล"}
                  name="email"
                  placeholder={en ? "Enter your email" : "กรอกอีเมล"}
                  type="email"
                />
                <AuthSubmitButton
                  className="h-auto min-h-14 w-full text-base tracking-normal whitespace-normal sm:text-lg"
                  pendingLabel={en ? "Sending link..." : "กำลังส่งลิงก์…"}
                >
                  {mode === "resend"
                    ? resendLabel
                    : en
                      ? "Send reset link"
                      : "ส่งลิงก์ตั้งรหัสผ่านใหม่"}
                </AuthSubmitButton>
              </form>
            ) : mode === "reset" ? (
              <form action={updatePassword} className="mt-8 space-y-5">
                <input name="next" type="hidden" value={next} />
                <input name="resetOwner" type="hidden" value={resetOwner} />
                <AuthInput
                  autoComplete="new-password"
                  autoFocus
                  label={en ? "New Password" : "รหัสผ่านใหม่"}
                  minLength={8}
                  name="password"
                  placeholder={en ? "At least 8 characters" : "อย่างน้อย 8 ตัวอักษร"}
                  type="password"
                />
                <AuthInput
                  autoComplete="new-password"
                  label={en ? "Confirm Password" : "ยืนยันรหัสผ่านใหม่"}
                  minLength={8}
                  name="passwordConfirmation"
                  placeholder={en ? "Enter your password again" : "กรอกรหัสผ่านใหม่อีกครั้ง"}
                  type="password"
                />
                <AuthSubmitButton
                  className="h-14 w-full text-lg"
                  pendingLabel={en ? "Updating..." : "กำลังบันทึก…"}
                >
                  {en ? "Update password" : "บันทึกรหัสผ่านใหม่"}
                </AuthSubmitButton>
              </form>
            ) : (
              <form
                action={mode === "signup" ? signUpWithPassword : signInWithPassword}
                className="mt-6 space-y-5"
              >
                <input name="next" type="hidden" value={next} />
                {mode === "signup" && (
                  <AuthInput
                    autoComplete="name"
                    autoFocus
                    label={en ? "Display Name" : "ชื่อที่แสดง"}
                    name="displayName"
                    placeholder={en ? "Your name" : "กรอกชื่อที่ต้องการแสดง"}
                    type="text"
                  />
                )}
                <AuthInput
                  autoComplete="email"
                  autoFocus={mode === "signin"}
                  label={en ? "Email Address" : "อีเมล"}
                  name="email"
                  placeholder={en ? "Enter your email" : "กรอกอีเมล"}
                  type="email"
                />
                <div>
                  <div className="mb-[-1.25rem] flex justify-end">
                    {mode === "signin" && (
                      <Link
                        className="z-10 font-label text-xs font-bold tracking-[0.08em] text-primary uppercase hover:underline"
                        href={{ pathname: "/login", query: { mode: "forgot", next } }}
                      >
                        {en ? "Forgot?" : "ลืมรหัสผ่าน?"}
                      </Link>
                    )}
                  </div>
                  <AuthInput
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    label={en ? "Password" : "รหัสผ่าน"}
                    minLength={mode === "signup" ? 8 : undefined}
                    name="password"
                    placeholder={en ? "Enter your password" : "กรอกรหัสผ่าน"}
                    type="password"
                  />
                </div>
                <AuthSubmitButton
                  className="h-14 w-full text-lg"
                  pendingLabel={mode === "signup" ? creating : signingIn}
                >
                  {mode === "signup" ? signupLabel : signinLabel}
                </AuthSubmitButton>
              </form>
            )}

            {emailEnabled && (
              <div className="mt-7 text-center">
                {mode === "signin" && (
                  <Link
                    className="mb-4 block text-primary hover:underline"
                    href={{ pathname: "/login", query: { mode: "resend", next } }}
                  >
                    {resendLabel}
                  </Link>
                )}
                {mode === "signin" ? (
                  auth?.signup && (
                    <p className="text-muted-foreground">
                      {en ? "Don't have an account?" : "ยังไม่มีบัญชีใช่ไหม"}{" "}
                      <Link
                        className="font-bold text-primary hover:underline"
                        href={{ pathname: "/login", query: { mode: "signup", next } }}
                      >
                        {en ? "Sign up" : "สมัครสมาชิก"}
                      </Link>
                    </p>
                  )
                ) : (
                  <Link
                    className="font-bold text-primary hover:underline"
                    href={{ pathname: "/login", query: { next } }}
                  >
                    {en ? "Back to sign in" : "กลับไปหน้าเข้าสู่ระบบ"}
                  </Link>
                )}
              </div>
            )}

            {auth?.apple && (
              <p className="mt-7 flex items-center justify-center gap-2 border-t border-border pt-5 text-center text-xs text-muted-foreground">
                <AppleMac
                  aria-hidden="true"
                  className="size-[18px] shrink-0"
                  fill="currentColor"
                  strokeWidth={0}
                />{" "}
                {en
                  ? "Sign in with Apple is available in the Goal iOS app."
                  : "เข้าสู่ระบบด้วย Apple ได้ในแอป Goal บน iOS"}
              </p>
            )}
            {mode === "signup" && (
              <p className="mt-4 text-center text-xs leading-5 text-muted-foreground">
                <Link className="text-foreground hover:underline" href="/privacy">
                  {en ? "Privacy policy" : "นโยบายความเป็นส่วนตัว"}
                </Link>
                {" · "}
                <Link className="text-foreground hover:underline" href="/support">
                  {en ? "Get help" : "ติดต่อฝ่ายช่วยเหลือ"}
                </Link>
              </p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
