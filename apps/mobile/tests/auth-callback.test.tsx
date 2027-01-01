import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Pressable, Text } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import AuthScreen from "../app/auth";

import AuthCallback from "../app/auth/callback";
import { authDestination } from "@/lib/auth/signup-destination";
import { exchangeCallback, continueWithOAuth, linkOAuthIdentity } from "@/lib/auth/oauth";
import { openAuthSessionAsync } from "expo-web-browser";

const mockStore = new Map<string, string>();
const mockSession = jest.fn(async () => ({
  data: {
    session: { user: { id: "signup-user", email: "member@example.com" as string | undefined } },
  },
}));
const mockRequest = jest.fn(async () => ({ error: null }));
const mockResend = jest.fn(async () => ({ error: null as Error | null }));
const mockSignIn = jest.fn(async () => ({ error: { code: "email_not_confirmed" } }));
const mockSignup = jest.fn(async () => ({
  data: { session: null, user: { id: "signup-user" } },
  error: null,
}));
const mockSettings = jest.fn<
  () => { external: { email: boolean; google: boolean }; disable_signup?: boolean }
>(() => ({ external: { email: true, google: true } }));
jest.mock("@/lib/auth/providers", () => ({
  useAuthSettings: () => mockSettings(),
}));
jest.mock("@/lib/auth/apple", () => ({ continueWithApple: jest.fn() }));
jest.mock("@/lib/auth/secure-storage", () => ({
  secureSessionStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStore.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStore.delete(key);
    },
  },
}));
const mockExchange =
  jest.fn<
    (code: string) => Promise<{ data: { session: object; redirectType?: string }; error: null }>
  >();
const mockUpdate = jest.fn(async () => ({ error: null as null | { code: string } }));
jest.mock("expo-auth-session", () => ({ makeRedirectUri: () => "goal://auth/callback" }));
jest.mock("expo-web-browser", () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: jest.fn(),
}));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: mockSession,
      exchangeCodeForSession: mockExchange,
      updateUser: mockUpdate,
      signUp: mockSignup,
      signInWithPassword: mockSignIn,
      resend: mockResend,
      resetPasswordForEmail: mockRequest,
      linkIdentity: async () => ({ data: { url: "https://login.example" }, error: null }),
      signInWithOAuth: async () => ({ data: { url: "https://login.example" }, error: null }),
    },
  }),
}));

function SignupMatch() {
  const { fixtureId, tab, language, analysisId, newsLanguage } = useLocalSearchParams();
  if (tab === "news")
    return (
      <Pressable onPress={() => router.push("/auth")}>
        <Text>{`ACCESS MATCH ${fixtureId} NEWS ${language} ${newsLanguage}`}</Text>
      </Pressable>
    );
  if (tab === "ai")
    return (
      <Pressable onPress={() => router.push("/auth")}>
        <Text>{`ACCESS MATCH ${fixtureId} ${language} ${analysisId}`}</Text>
      </Pressable>
    );
  return (
    <Pressable onPress={() => router.push("/auth")}>
      <Text>
        ACCESS MATCH {fixtureId}
        {tab === "lineups" ? " LINEUPS" : ""}
      </Text>
    </Pressable>
  );
}
const routes = {
  "auth/callback": AuthCallback,
  news: function News() {
    const { tab, mode, language, category } = useLocalSearchParams();
    return (
      <Pressable onPress={() => router.push("/auth")}>
        <Text>{`READ ${mode ?? tab} ${language} ${category ?? "all"}`}</Text>
      </Pressable>
    );
  },
  account: function Account() {
    const { language } = useLocalSearchParams();
    return <Text>MY PROFILE{language === "en" ? " EN" : ""}</Text>;
  },
  auth: AuthScreen,
  community: function Community() {
    const { language, section } = useLocalSearchParams();
    return (
      <Text>
        MY COMMUNITY{language === "en" ? " EN" : ""}
        {section ? " " + section : ""}
      </Text>
    );
  },
  "match/[fixtureId]": SignupMatch,
};
async function signup(initialUrl: string) {
  const screen = await renderRouter(
    {
      ...routes,
      _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
    },
    { initialUrl },
  );
  if (initialUrl.startsWith("/match")) await fireEvent.press(screen.getByText(/ACCESS MATCH/));
  if (initialUrl.startsWith("/news")) await fireEvent.press(screen.getByText(/READ /));
  const en = initialUrl.startsWith("/auth") && initialUrl.includes("language=en");
  await fireEvent.press(
    screen.getByText(en ? "New here? Create an account" : "ยังไม่มีบัญชี? สร้างบัญชี"),
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText(en ? "Display name" : "ชื่อที่แสดง"),
    "Tester",
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText(en ? "Email" : "อีเมล"),
    "member@example.com",
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText(en ? "Password (8+ characters)" : "รหัสผ่านอย่างน้อย 8 ตัวอักษร"),
    "password123",
  );
  await fireEvent.press(screen.getByText(en ? "CREATE ACCOUNT" : "สมัครสมาชิก"));
  expect(
    await screen.findByText(en ? /Open the confirmation link/ : /กรุณาเปิดลิงก์ยืนยัน/),
  ).toBeTruthy();
  expect(mockSignup).toHaveBeenCalledWith(
    expect.objectContaining({
      options: expect.objectContaining({ emailRedirectTo: "goal://auth/callback" }),
    }),
  );
  await screen.unmount();
}
async function reset(initialUrl: string) {
  const screen = await renderRouter(
    {
      ...routes,
      _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
    },
    { initialUrl },
  );
  if (initialUrl.startsWith("/match")) await fireEvent.press(screen.getByText(/ACCESS MATCH/));
  await fireEvent.changeText(screen.getByPlaceholderText("อีเมล"), "MEMBER@example.com");
  await fireEvent.press(screen.getByText("ลืมรหัสผ่าน"));
  expect(await screen.findByText(/หากมีบัญชีนี้/)).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledWith("MEMBER@example.com", {
    redirectTo: "goal://auth/callback",
  });
  await screen.unmount();
}
async function enterNewPassword(code: string, en = false) {
  mockExchange.mockResolvedValueOnce({
    data: { session: {}, redirectType: "recovery" },
    error: null,
  });
  const screen = await renderRouter(routes, {
    initialUrl: "/auth/callback?code=" + code + "&next=community",
  });
  await fireEvent.changeText(
    await screen.findByPlaceholderText(
      en ? "New password (8+ characters)" : "รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร",
    ),
    "new-password",
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText(en ? "Confirm new password" : "ยืนยันรหัสผ่านใหม่"),
    "new-password",
  );
  return screen;
}
describe("mobile auth callback", () => {
  it.each(["signup", "recovery", "resend"])(
    "removes the %s form and callback when a link opens over the existing match",
    async (kind) => {
      const screen = await renderRouter(
        {
          ...routes,
          index: () => <Text>HOME</Text>,
          _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
        },
        { initialUrl: "/" },
      );
      await act(async () => router.push("/match/17?tab=lineups"));
      await fireEvent.press(screen.getByText("ACCESS MATCH 17 LINEUPS"));
      if (kind === "signup") {
        await fireEvent.press(screen.getByText("ยังไม่มีบัญชี? สร้างบัญชี"));
        await fireEvent.changeText(screen.getByPlaceholderText("ชื่อที่แสดง"), "Tester");
      }
      await fireEvent.changeText(screen.getByPlaceholderText("อีเมล"), "member@example.com");
      await fireEvent.changeText(screen.getByPlaceholderText(/^รหัสผ่าน/), "password123");
      await fireEvent.press(
        screen.getByText(
          kind === "signup"
            ? "สมัครสมาชิก"
            : kind === "resend"
              ? "ส่งลิงก์ยืนยันอีเมลอีกครั้ง"
              : "ลืมรหัสผ่าน",
        ),
      );
      expect(screen.getByPlaceholderText(/^รหัสผ่าน/).props.value).toBe("");
      mockExchange.mockResolvedValueOnce({
        data: { session: {}, redirectType: kind === "recovery" ? "recovery" : undefined },
        error: null,
      });
      await act(async () =>
        router.push({ pathname: "/auth/callback", params: { code: "warm-" + kind } }),
      );
      if (kind === "recovery") {
        await fireEvent.changeText(
          await screen.findByPlaceholderText("รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร"),
          "other-password",
        );
        await fireEvent.changeText(
          screen.getByPlaceholderText("ยืนยันรหัสผ่านใหม่"),
          "other-password",
        );
        await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
      }
      expect(await screen.findByText("ACCESS MATCH 17 LINEUPS")).toBeTruthy();
      await act(async () => router.back());
      expect(screen.queryByPlaceholderText(/^รหัสผ่าน/)).toBeNull();
      expect(screen.getByText("HOME")).toBeTruthy();
    },
  );
  it("shows Thai fields and actions for sign-in, signup and expired confirmation links", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/auth?next=community" });
    expect(screen.getByPlaceholderText("อีเมล").props.accessibilityLabel).toBe("อีเมล");
    expect(screen.getByPlaceholderText("รหัสผ่าน").props.autoComplete).toBe("current-password");
    const submit = screen.getByRole("button", { name: "เข้าสู่ระบบ" });
    expect(submit.props.className).toContain("bg-primary");
    await fireEvent.press(screen.getByText("ยังไม่มีบัญชี? สร้างบัญชี"));
    expect(screen.getByPlaceholderText("รหัสผ่านอย่างน้อย 8 ตัวอักษร").props.autoComplete).toBe(
      "new-password",
    );
    expect(screen.getByText("สมัครสมาชิก").props.className).toContain("text-primary-foreground");
    await screen.unmount();
    await signup("/auth?next=community");
    const retry = await renderRouter(routes, { initialUrl: "/auth/callback?error=expired" });
    expect(await retry.findByPlaceholderText("อีเมล")).toBeTruthy();
    expect(retry.getByText("ส่งลิงก์ยืนยันอีเมลอีกครั้ง")).toBeTruthy();
  });
  it("does not carry the sign-in password into a different form", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/auth?language=en" });
    await fireEvent.changeText(screen.getByPlaceholderText(/^Password/), "password123");
    await fireEvent.press(screen.getByText("New here? Create an account"));
    expect(screen.getByPlaceholderText("Password (8+ characters)").props.autoComplete).toBe(
      "new-password",
    );
    expect(screen.getByPlaceholderText(/^Password/).props.value).toBe("");
  });
  it("preserves a different match opened while waiting for the email", async () => {
    await signup("/match/17?tab=lineups");
    const screen = await renderRouter(
      {
        ...routes,
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
      },
      { initialUrl: "/match/33?tab=lineups" },
    );
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    await act(async () => router.push("/auth/callback?code=warm-match-different"));
    expect(await screen.findByText("ACCESS MATCH 17 LINEUPS")).toBeTruthy();
    await act(async () => router.back());
    expect(screen.getByText("ACCESS MATCH 33 LINEUPS")).toBeTruthy();
  });
  it("returns from a successful direct email callback without leaving a sign-in form behind", async () => {
    const screen = await renderRouter(
      {
        ...routes,
        index: () => <Text>HOME</Text>,
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
      },
      { initialUrl: "/" },
    );
    await act(async () => router.push("/auth?next=community&section=inbox&language=en"));
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "member@example.com");
    await fireEvent.press(screen.getByText("Resend confirmation email"));
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    await act(async () => router.push("/auth/callback?code=warm-inbox"));
    expect(await screen.findByText("MY COMMUNITY EN inbox")).toBeTruthy();
    await act(async () => router.back());
    expect(screen.getByText("HOME")).toBeTruthy();
  });
  it("uses web email action and notice colors and clears an error on a successful retry", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/auth?language=en" });
    const button = screen.getByRole("button", { name: "SIGN IN" });
    expect(screen.getByPlaceholderText("Password").props.autoComplete).toBe("current-password");
    expect(button.props.className).toContain("bg-primary");
    expect(button.props.className).toContain("disabled:opacity-50");
    expect(screen.getByText("SIGN IN").props.className).toContain("text-primary-foreground");
    expect(screen.getByText("Sign in").props.className).toContain("font-headline ");
    await fireEvent.press(screen.getByText("Resend confirmation email"));
    const error = await screen.findByText(/Enter your signup email/);
    expect(error.props.className).toContain("text-destructive");
    expect(error.props.accessibilityRole).toBe("alert");
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "member@example.com");
    await fireEvent.press(screen.getByText("Resend confirmation email"));
    const sent = await screen.findByText(/If your account is unconfirmed/);
    expect(sent.props.className).toContain("text-muted");
    expect(sent.props.accessibilityLiveRegion).toBe("polite");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("explains delivery restrictions and throttling in English without displaying provider details", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/auth?language=en" });
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "member@example.com");
    mockResend.mockResolvedValueOnce({
      error: Object.assign(new Error("private details"), { code: "email_address_not_authorized" }),
    });
    await fireEvent.press(screen.getByText("Resend confirmation email"));
    expect(await screen.findByText(/Email delivery to this address is unavailable/)).toBeTruthy();
    expect(screen.queryByText(/private details/)).toBeNull();
    mockRequest.mockRejectedValueOnce({ status: 429 });
    await fireEvent.press(screen.getByText("Forgot password?"));
    expect(await screen.findByText(/Too many requests/)).toBeTruthy();
  });
  it("lets a member retry a reused password on the same recovery form", async () => {
    const screen = await enterNewPassword("reused-password");
    mockUpdate.mockResolvedValueOnce({ error: { code: "same_password" } });
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    expect(
      (await screen.findByText(/กรุณาใช้รหัสผ่านใหม่ที่ต่างจากรหัสเดิม/)).props.className,
    ).toContain("text-destructive");
    await fireEvent.changeText(
      screen.getByPlaceholderText("รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร"),
      "another-password",
    );
    await fireEvent.changeText(
      screen.getByPlaceholderText("ยืนยันรหัสผ่านใหม่"),
      "another-password",
    );
    expect(screen.queryByText(/ต่างจากรหัสเดิม/)).toBeNull();
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
  it.each([
    ["/news?mode=personalized&language=en", "READ personalized en all"],
    ["/news?tab=personalized&language=th", "READ personalized th all"],
    ["/news?mode=transfer&language=en", "READ latest en transfer"],
    ["/match/42?tab=news&language=en&newsLanguage=th", "ACCESS MATCH 42 NEWS en th"],
  ])("preserves the trusted feed when confirming via email from %s", async (url, expected) => {
    await signup(url);
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl:
        "/auth/callback?code=feed-" + encodeURIComponent(expected) + "&mode=trending&tab=ai",
    });
    expect(await screen.findByText(expected)).toBeTruthy();
  });
  it("requires a nonblank display name before signing up by email", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/auth?language=en" });
    await fireEvent.press(screen.getByText("New here? Create an account"));
    await fireEvent.changeText(screen.getByPlaceholderText("Display name"), "   ");
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "member@example.com");
    await fireEvent.changeText(screen.getByPlaceholderText(/^Password/), "password123");
    await fireEvent.press(screen.getByText("CREATE ACCOUNT"));
    expect(mockSignup).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a display name.")).toBeTruthy();
  });
  it("requests a replacement confirmation without trusting callback parameters or displaying the stored account", async () => {
    await signup("/auth?next=community&language=en");
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?error_code=otp_expired&language=th&next=account",
    });
    expect(await screen.findByText(/This link is invalid or expired/)).toBeTruthy();
    expect(screen.getByPlaceholderText("Email").props.value).toBe("");
    expect(mockResend).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "member@example.com");
    await fireEvent.press(screen.getByText("Resend confirmation email"));
    expect((await screen.findByText(/Open the new link/)).props.className).toContain("text-muted");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mockResend).toHaveBeenCalledWith({
      type: "signup",
      email: "member@example.com",
      options: { emailRedirectTo: "goal://auth/callback" },
    });
    await screen.unmount();
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const after = await renderRouter(routes, { initialUrl: "/auth/callback?code=retry-confirmed" });
    expect(await after.findByText("MY COMMUNITY EN")).toBeTruthy();
  });
  it("keeps recovery separate from signup, retries a throttled email and resumes the original match", async () => {
    const id = "e1b36b79-56f4-4324-b19a-69cb25046a22";
    await reset("/match/42?tab=ai&language=en&analysisId=" + id);
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?error=denied&next=account",
    });
    const button = await screen.findByText("Send new reset link");
    expect(screen.queryByText("Resend confirmation email")).toBeNull();
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "MEMBER@example.com");
    mockRequest.mockRejectedValueOnce({ status: 429 });
    await fireEvent.press(button);
    expect(await screen.findByText(/Too many requests/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Send new reset link"));
    expect(await screen.findByText(/Open the new link/)).toBeTruthy();
    await screen.unmount();
    const after = await enterNewPassword("retry-recovery", true);
    await fireEvent.press(after.getByText("Save password"));
    expect(await after.findByText("ACCESS MATCH 42 en " + id)).toBeTruthy();
  });
  it("does not offer an email action without a recent request from this device", async () => {
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?error=denied&mode=recovery&language=en",
    });
    expect(await screen.findByText(/ลิงก์ไม่ถูกต้อง/)).toBeTruthy();
    expect(screen.queryByPlaceholderText("Email")).toBeNull();
  });
  it("rejects email callbacks containing an empty error parameter", async () => {
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=bad-link&error=",
    });
    expect(await screen.findByText(/ลิงก์ไม่ถูกต้อง/)).toBeTruthy();
    expect(mockExchange).not.toHaveBeenCalled();
  });
  it("shows a clear unavailable state when email and social sign-in are disabled", async () => {
    mockSettings.mockReturnValueOnce({ external: { email: false, google: false } });
    const screen = await renderRouter(routes, { initialUrl: "/auth?language=en" });
    expect(screen.getByText("Sign-in is currently unavailable.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Email")).toBeNull();
  });
  beforeEach(() => {
    mockStore.clear();
    mockExchange.mockReset();
    mockSignup.mockClear();
    mockUpdate.mockClear();
    mockResend.mockClear();
  });
  it.each([true, false])(
    "resends signup confirmation and restores only the intended account (same=%s)",
    async (same) => {
      const screen = await renderRouter(routes, { initialUrl: "/auth?next=community" });
      await fireEvent.changeText(screen.getByPlaceholderText("อีเมล"), "MEMBER@example.com");
      await fireEvent.changeText(screen.getByPlaceholderText(/^รหัสผ่าน/), "password123");
      await fireEvent.press(screen.getByRole("button", { name: "เข้าสู่ระบบ" }));
      expect(await screen.findByText(/กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ/)).toBeTruthy();
      const button = screen.getByText("ส่งลิงก์ยืนยันอีเมลอีกครั้ง");
      mockResend.mockResolvedValueOnce({ error: new Error("offline") });
      await fireEvent.press(button);
      expect(await screen.findByText(/ส่งลิงก์ยืนยันไม่ได้/)).toBeTruthy();
      await fireEvent.press(screen.getByText("ส่งลิงก์ยืนยันอีเมลอีกครั้ง"));
      expect(await screen.findByText(/กรุณาเปิดลิงก์ยืนยัน/)).toBeTruthy();
      expect(mockResend).toHaveBeenCalledWith({
        type: "signup",
        email: "MEMBER@example.com",
        options: { emailRedirectTo: "goal://auth/callback" },
      });
      await screen.unmount();
      mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
      if (!same)
        mockSession.mockResolvedValueOnce({
          data: { session: { user: { id: "other", email: "another@example.com" } } },
        });
      const confirmed = await renderRouter(routes, {
        initialUrl: "/auth/callback?code=resend-" + String(same),
      });
      expect(await confirmed.findByText(same ? "MY COMMUNITY" : "MY PROFILE")).toBeTruthy();
    },
  );
  it("restores a trusted AI match and language after password recovery, once", async () => {
    const id = "e1b36b79-56f4-4324-b19a-69cb25046a22";
    await reset("/match/42?tab=ai&language=en&analysisId=" + id);
    const screen = await enterNewPassword("recover-match", true);
    await fireEvent.press(screen.getByText("Save password"));
    expect(await screen.findByText("ACCESS MATCH 42 en " + id)).toBeTruthy();
    await screen.unmount();
    const again = await enterNewPassword("recover-again");
    await fireEvent.press(again.getByText("บันทึกรหัสผ่าน"));
    expect(await again.findByText("MY PROFILE")).toBeTruthy();
  });
  it("ignores a recovery destination belonging to another email", async () => {
    await reset("/auth?next=community");
    mockSession.mockResolvedValue({
      data: { session: { user: { id: "other", email: "other@example.com" } } },
    });
    try {
      const screen = await enterNewPassword("recover-other");
      await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
      expect(await screen.findByText("MY PROFILE")).toBeTruthy();
    } finally {
      mockSession.mockResolvedValue({
        data: { session: { user: { id: "signup-user", email: "member@example.com" } } },
      });
    }
  });
  it("will not update a session changed after recovery began", async () => {
    const screen = await enterNewPassword("recover-switched");
    mockSession.mockResolvedValueOnce({
      data: { session: { user: { id: "other", email: "other@example.com" } } },
    });
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    expect(await screen.findByText(/ลิงก์ไม่ถูกต้อง/)).toBeTruthy();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("keeps a lineup alert across email confirmation on a cold launch", async () => {
    await signup("/match/17?tab=lineups");
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=signup-lineups" });
    expect(await screen.findByText("ACCESS MATCH 17 LINEUPS")).toBeTruthy();
  });
  it("filters AI notification parameters on email signup", async () => {
    await signup("/match/17?tab=ai&language=fr&analysisId=invalid");
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=signup-ai" });
    expect(await screen.findByText("ACCESS MATCH 17 undefined undefined")).toBeTruthy();
  });
  it("keeps the existing match on browser-only OAuth completion", async () => {
    jest.mocked(openAuthSessionAsync).mockResolvedValueOnce({
      type: "success",
      url: "goal://auth/callback?code=browser-only",
    });
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const id = "e1b36b79-56f4-4324-b19a-69cb25046a22";
    const screen = await renderRouter(
      {
        ...routes,
        _layout: () => <Stack screenOptions={{ animation: "none", headerShown: false }} />,
      },
      { initialUrl: "/match/42?tab=ai&language=en&analysisId=" + id },
    );
    await fireEvent.press(screen.getByText(/ACCESS MATCH/));
    await fireEvent.press(screen.getByText("GOOGLE"));
    expect(await screen.findByText("ACCESS MATCH 42 en " + id)).toBeTruthy();
    expect(mockExchange).toHaveBeenCalledTimes(1);
  });
  it("uses the same destination when Android delivers an OAuth result to the router first", async () => {
    let confirm!: () => void;
    jest.mocked(openAuthSessionAsync).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirm = () =>
            resolve({ type: "success", url: "goal://auth/callback?code=double-android" });
        }),
    );
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const browser = continueWithOAuth("google", {
      pathname: "/match/[fixtureId]",
      params: { fixtureId: 52 },
    });
    await waitFor(() => expect(confirm).toBeDefined());
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=double-android" });
    expect(await screen.findByText("ACCESS MATCH 52")).toBeTruthy();
    confirm();
    await expect(browser).resolves.toBe(false);
    expect(mockExchange).toHaveBeenCalledTimes(1);
  });
  it("returns identity links to the same account in English on duplicate Android delivery", async () => {
    await signup("/auth?next=community");
    jest
      .mocked(openAuthSessionAsync)
      .mockResolvedValueOnce({ type: "success", url: "goal://auth/callback?code=link-english" });
    mockExchange.mockResolvedValueOnce({
      data: { session: { user: { id: "signup-user" } } },
      error: null,
    });
    await expect(linkOAuthIdentity("google", true)).resolves.toBe(true);
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=link-english" });
    expect(await screen.findByText("MY PROFILE EN")).toBeTruthy();
    expect(mockExchange).toHaveBeenCalledTimes(1);
  });
  it("rejects an identity callback carrying an error even if it contains a code", async () => {
    jest.mocked(openAuthSessionAsync).mockResolvedValueOnce({
      type: "success",
      url: "goal://auth/callback?code=bad-link&error=denied",
    });
    await expect(linkOAuthIdentity("google")).rejects.toThrow();
    expect(mockExchange).not.toHaveBeenCalled();
  });
  it("preserves the browser-completed destination on a late duplicate Android link", async () => {
    jest.mocked(openAuthSessionAsync).mockResolvedValueOnce({
      type: "success",
      url: "goal://auth/callback?code=late-double-android",
    });
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    await expect(continueWithOAuth("google", { pathname: "/community" })).resolves.toBe(true);
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=late-double-android",
    });
    expect(await screen.findByText("MY COMMUNITY")).toBeTruthy();
    expect(mockExchange).toHaveBeenCalledTimes(1);
  });
  it("does not let the browser navigate while the Android callback is checking the session", async () => {
    let confirm!: () => void;
    let release!: () => void;
    jest.mocked(openAuthSessionAsync).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirm = () =>
            resolve({ type: "success", url: "goal://auth/callback?code=slow-session" });
        }),
    );
    mockSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              data: { session: { user: { id: "signup-user", email: "member@example.com" } } },
            });
        }),
    );
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const browser = continueWithOAuth("google", "/community");
    await waitFor(() => expect(confirm).toBeDefined());
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=slow-session" });
    await waitFor(() => expect(release).toBeDefined());
    confirm();
    const browserNavigates = await browser;
    release();
    expect(await screen.findByText("MY COMMUNITY")).toBeTruthy();
    expect(browserNavigates).toBe(false);
    expect(mockExchange).toHaveBeenCalledTimes(1);
  });
  it("cannot reuse a pending signup destination for a recovery callback", async () => {
    await signup("/auth?next=community");
    const screen = await enterNewPassword("recover-signup-ignored");
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
  it("restores the English account page after signup even with conflicting callback params", async () => {
    await signup("/auth?next=account&language=en");
    mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=english-account&next=community&language=th",
    });
    expect(await screen.findByText("MY PROFILE EN")).toBeTruthy();
  });
  it.each(["inbox", "follows", "unknown"])(
    "restores only a supported section from the original signup (%s)",
    async (section) => {
      await signup("/auth?next=community&language=en&section=" + section);
      mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
      const screen = await renderRouter(routes, {
        initialUrl: "/auth/callback?code=section-" + section + "&section=bad",
      });
      expect(
        await screen.findByText("MY COMMUNITY EN" + (section === "unknown" ? "" : " " + section)),
      ).toBeTruthy();
    },
  );
  it("restores English Community after email confirmation without trusting callback parameters", async () => {
    await signup("/auth?next=community&language=en");
    mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=english-community&language=th",
    });
    expect(await screen.findByText("MY COMMUNITY EN")).toBeTruthy();
  });
  it("resumes email signup once after a cold start without changing the allowlisted redirect URL", async () => {
    await signup("/auth?next=community");
    mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=community-callback",
    });
    expect(await screen.findByText("MY COMMUNITY")).toBeTruthy();
    await screen.unmount();
    const again = await renderRouter(routes, { initialUrl: "/auth/callback?code=new-link" });
    expect(await again.findByText("MY PROFILE")).toBeTruthy();
  });
  it("restores the real originating match after confirming by email", async () => {
    await signup("/match/27");
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=match-callback" });
    expect(await screen.findByText("ACCESS MATCH 27")).toBeTruthy();
  });
  it("does not reuse a signup destination for another identity or an expired signup", async () => {
    await signup("/auth?next=community");
    mockExchange.mockResolvedValue({ data: { session: {} }, error: null });
    mockSession.mockResolvedValueOnce({
      data: { session: { user: { id: "unrelated-account", email: undefined } } },
    });
    const other = await renderRouter(routes, { initialUrl: "/auth/callback?code=other-login" });
    expect(await other.findByText("MY PROFILE")).toBeTruthy();
    await other.unmount();
    await signup("/auth?next=community");
    const now = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(now + 3_600_001);
    try {
      const expired = await renderRouter(routes, {
        initialUrl: "/auth/callback?code=expired-signup",
      });
      expect(await expired.findByText("MY PROFILE")).toBeTruthy();
    } finally {
      clock.mockRestore();
    }
  });
  it("rejects untrusted next parameters on both signup and callback", async () => {
    await signup("/auth?next=https%3A%2F%2Funtrusted.example");
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=invalid-next&next=community",
    });
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
  it("deduplicates concurrent deliveries but allows retry when the network request failed", async () => {
    jest.useFakeTimers();
    mockExchange
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: { session: {} }, error: null });
    const initial = exchangeCallback("retry-link");
    expect(exchangeCallback("retry-link")).toBe(initial);
    await expect(initial).rejects.toThrow("offline");
    await expect(exchangeCallback("retry-link")).resolves.toBe(false);
    expect(mockExchange).toHaveBeenCalledTimes(2);
  });
  it("rejects ambiguous confirmation links carrying an error without consuming a code", async () => {
    mockExchange.mockClear();
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=bad&error=access_denied",
    });
    expect(await screen.findByText(/ลิงก์ไม่ถูกต้อง/)).toBeTruthy();
    expect(mockExchange).not.toHaveBeenCalled();
  });
  it("keeps a confirmed login usable if the optional return path cannot be checked", async () => {
    mockSession.mockRejectedValueOnce(new Error("unavailable"));
    mockExchange.mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=confirmed" });
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
  it("decodes an encoded sign-in callback exactly once", async () => {
    mockExchange.mockClear().mockResolvedValueOnce({ data: { session: {} }, error: null });
    const screen = await renderRouter(routes, {
      initialUrl: "/auth/callback?code=code%2Bcallback%2F%3D",
    });
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
    expect(mockExchange).toHaveBeenCalledWith("code+callback/=");
  });
  it("keeps the user on the recovery form until a new password has been saved", async () => {
    mockExchange.mockResolvedValueOnce({
      data: { session: {}, redirectType: "recovery" },
      error: null,
    });
    const screen = await renderRouter(routes, { initialUrl: "/auth/callback?code=recovery-link" });
    await fireEvent.changeText(
      await screen.findByPlaceholderText("รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร"),
      "new-password",
    );
    const confirm = screen.getByPlaceholderText("ยืนยันรหัสผ่านใหม่");
    await fireEvent.changeText(confirm, "different");
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(screen.getByText("รหัสผ่านไม่ตรงกัน")).toBeTruthy();
    await fireEvent.changeText(confirm, "new-password");
    await fireEvent.press(screen.getByText("บันทึกรหัสผ่าน"));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ password: "new-password" }));
    expect(await screen.findByText("MY PROFILE")).toBeTruthy();
  });
});

it.each(["team", "player", "league"])(
  "retains English for %s after login but drops arbitrary parameters",
  (kind) => {
    const id = kind + "Id";
    const name = kind + "/[" + id + "]";
    expect(
      authDestination(undefined, {
        name,
        params: { [id]: "39", language: "en", seasonId: "54", next: "https://example.org" },
      }),
    ).toEqual({
      pathname: "/" + name,
      params: { [id]: 39, language: "en", ...(kind === "league" && { seasonId: 54 }) },
    });
  },
);

it("does not copy untrusted match, language or feed parameters into a stored destination", () => {
  expect(
    authDestination(undefined, {
      name: "match/[fixtureId]",
      params: {
        fixtureId: "9",
        tab: "stats",
        language: "en",
        newsLanguage: "bad",
        analysisId: "bad",
        next: "//example.org",
      },
    }),
  ).toEqual({
    pathname: "/match/[fixtureId]",
    params: { fixtureId: 9, tab: "stats", language: "en" },
  });
  expect(
    authDestination(undefined, {
      name: "news",
      params: {
        tab: "trending",
        mode: "//example.org",
        category: "breaking",
        language: ["en"],
        next: "/other",
      },
    }),
  ).toEqual({ pathname: "/news", params: { tab: "latest", language: "th" } });
});
