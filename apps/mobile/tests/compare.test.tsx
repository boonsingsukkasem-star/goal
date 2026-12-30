import { ApiRequestError, type AiComparisonResponse } from "@goal-app/api-client";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter } from "expo-router/testing-library";
import { Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";

import { goalApi } from "@/lib/api";
import { AuthProvider } from "@/lib/auth/auth-context";
import AuthScreen from "../app/auth";
import CompareScreen from "../app/compare";

let mockMember: string | null = "member";
jest.mock("@/lib/auth/providers", () => ({
  useAuthSettings: () => ({ external: { email: true } }),
}));
jest.mock("@/lib/auth/oauth", () => ({}));
jest.mock("@/lib/auth/apple", () => ({}));
jest.mock("@/lib/auth/supabase", () => {
  type MockSession = { user: { id: string } } | null;
  let notify: (event: string, session: MockSession) => void;
  const auth = {
    onAuthStateChange(listener: typeof notify) {
      notify = listener;
      listener("INITIAL_SESSION", mockMember ? { user: { id: mockMember } } : null);
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    },
    async signInWithPassword() {
      notify("SIGNED_IN", { user: { id: "member" } });
      return { error: null };
    },
  };
  const client = { auth };
  return { getSupabaseClient: () => client, registerSessionAutoRefresh: () => jest.fn() };
});
jest.mock("@/lib/api", () => ({
  goalApi: {
    listFootballComparisonOptions: jest.fn(
      async ({ entityType, q, page }: { entityType: string; q?: string; page: number }) => {
        const data =
          entityType === "player"
            ? [
                { entityType, id: 4, displayName: "Alice" },
                { entityType, id: 5, displayName: "Bob" },
              ]
            : [
                { entityType, id: 1, name: "United" },
                { entityType, id: 2, name: "City" },
                { entityType, id: 3, name: "Villa" },
              ];
        return {
          data: q
            ? data.filter((item) => ("name" in item ? item.name : item.displayName).includes(q))
            : page === 1
              ? data.slice(0, 2)
              : data.slice(2),
          hasMore: !q && page === 1 && data.length > 2,
        };
      },
    ),
    requestAiComparison: jest.fn(async () => ({
      comparisonId: "compare-1",
      status: "completed",
      quotaRemaining: 7,
    })),
    getAiComparison: jest.fn(),
  },
}));
function Profile() {
  const { teamId, playerId } = useLocalSearchParams();
  return <Text>Profile {teamId ?? playerId}</Text>;
}
const routes = {
  _layout: () => (
    <AuthProvider>
      <Stack screenOptions={{ headerShown: false, animation: "none" }} />
    </AuthProvider>
  ),
  compare: CompareScreen,
  auth: AuthScreen,
  "team/[teamId]": Profile,
  "player/[playerId]": Profile,
};
const result: AiComparisonResponse = {
  comparisonId: "compare-1",
  entityType: "team",
  language: "th",
  leftId: 1,
  rightId: 2,
  status: "completed",
  updatedAt: "2026-12-30T00:00:00Z",
  result: {
    headline: "United vs City",
    verdict: "Even",
    confidence: 0.75,
    caveats: ["Only two recent games"],
    dimensions: [
      { edge: "even", name: "Goals", left: "1", right: "1", explanation: "Both scored" },
    ],
  },
};
async function advance(ms = 300) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}
async function start(initialUrl = "/compare") {
  const screen = await renderRouter(routes, { initialUrl });
  await advance();
  return screen;
}
async function chooseTeams() {
  const screen = await start();
  await fireEvent.press(screen.getAllByText("United")[0]!);
  await fireEvent.press(screen.getByText("City"));
  return screen;
}
describe("AI Compare", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockMember = "member";
    jest.mocked(goalApi.getAiComparison).mockReset().mockResolvedValue(result);
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it("keeps public selections across email login and reads a cached result without resubmitting", async () => {
    mockMember = null;
    const screen = await chooseTeams();
    expect(goalApi.requestAiComparison).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("เข้าสู่ระบบเพื่อใช้ AI Compare"));
    await fireEvent.changeText(screen.getByPlaceholderText("Email"), "test@example.org");
    await fireEvent.changeText(
      screen.getByPlaceholderText("Password (8+ characters)"),
      "secure-test-password",
    );
    await fireEvent.press(screen.getByText("SIGN IN"));
    expect(screen.getByText(/เลือกแล้ว.*United/)).toBeTruthy();
    expect(screen.getByText(/เลือกแล้ว.*City/)).toBeTruthy();
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(goalApi.requestAiComparison).toHaveBeenCalledWith({
      entityType: "team",
      leftId: 1,
      rightId: 2,
      language: "th",
    });
    expect(goalApi.getAiComparison).toHaveBeenCalledWith("compare-1");
    expect(screen.getByText("United vs City")).toBeTruthy();
    expect(screen.getByText("United · 1")).toBeTruthy();
    expect(screen.getByText(/Only two recent games/)).toBeTruthy();
    expect(goalApi.requestAiComparison).toHaveBeenCalledTimes(1);
  });
  it("excludes the opposing team immediately and never reports empty while a search is pending", async () => {
    const screen = await start();
    await fireEvent.press(screen.getAllByText("United")[0]!);
    expect(screen.queryByText("United")).toBeNull();
    const search = screen.getByLabelText("ค้นหาทีม B");
    await fireEvent.changeText(search, "Villa");
    expect(screen.queryByText("ไม่พบข้อมูลที่ตรงกับคำค้นหา")).toBeNull();
    await advance();
    await fireEvent.press(screen.getByText("Villa"));
    await fireEvent.press(screen.getByText(/เลือกแล้ว.*Villa/));
    expect(screen.getByText("Profile 3")).toBeTruthy();
  });
  it("browses pages, opens the player tab directly and clears a pending poll on change", async () => {
    const screen = await start("/compare?entityType=player");
    await fireEvent.press(screen.getAllByText("Alice")[0]!);
    await fireEvent.press(screen.getByText("Bob"));
    jest.mocked(goalApi.getAiComparison).mockResolvedValueOnce({
      ...result,
      entityType: "player",
      leftId: 4,
      rightId: 5,
      status: "running",
      result: null,
    });
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(goalApi.requestAiComparison).toHaveBeenCalledWith({
      entityType: "player",
      language: "th",
      leftId: 4,
      rightId: 5,
    });
    await fireEvent.press(screen.getByText("TEAM"));
    await advance();
    await fireEvent.press(screen.getAllByText("ถัดไป")[0]!);
    await advance(5000);
    expect(screen.getByText("Villa")).toBeTruthy();
    expect(goalApi.getAiComparison).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("United vs City")).toBeNull();
  });
  it("polls until completion, retries a failed read without another POST, and clears the last result on request errors", async () => {
    const screen = await chooseTeams();
    jest
      .mocked(goalApi.getAiComparison)
      .mockResolvedValueOnce({ ...result, status: "queued", result: null })
      .mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(screen.getByText("AI กำลังเปรียบเทียบ…")).toBeTruthy();
    await advance(5000);
    await fireEvent.press(screen.getByText(/ตรวจสอบผลอีกครั้ง/));
    expect(screen.getByText("United vs City")).toBeTruthy();
    expect(goalApi.requestAiComparison).toHaveBeenCalledTimes(1);
    jest
      .mocked(goalApi.requestAiComparison)
      .mockRejectedValueOnce(new ApiRequestError("limit", 429));
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(screen.getByText(/ใช้สิทธิ์ AI ครบ/)).toBeTruthy();
    expect(screen.queryByText("United vs City")).toBeNull();
    jest
      .mocked(goalApi.requestAiComparison)
      .mockRejectedValueOnce(new ApiRequestError("expired", 401));
    await fireEvent.press(screen.getByText("COMPARE"));
    await fireEvent.press(screen.getByText(/เข้าสู่ระบบใหม่/));
    expect(screen.getByText("SIGN IN")).toBeTruthy();
  });

  it("stops checking a failed job and starts a fresh request only after another explicit submission", async () => {
    const screen = await chooseTeams();
    jest
      .mocked(goalApi.getAiComparison)
      .mockResolvedValueOnce({ ...result, status: "failed", result: null });
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(screen.getByText(/วิเคราะห์ไม่สำเร็จ/)).toBeTruthy();
    expect(screen.queryByText(/ตรวจสอบผลอีกครั้ง/)).toBeNull();
    await advance(10000);
    expect(goalApi.getAiComparison).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(goalApi.requestAiComparison).toHaveBeenCalledTimes(2);
    expect(screen.getByText("United vs City")).toBeTruthy();
  });
  it("bounds a long-running comparison and checks again without spending another request", async () => {
    const screen = await chooseTeams();
    jest
      .mocked(goalApi.getAiComparison)
      .mockResolvedValue({ ...result, status: "running", result: null });
    await fireEvent.press(screen.getByText("COMPARE"));
    await advance(180000);
    const retry = screen.getByText(/ใช้เวลานานกว่าปกติ/);
    const calls = jest.mocked(goalApi.getAiComparison).mock.calls.length;
    await advance(30000);
    expect(goalApi.getAiComparison).toHaveBeenCalledTimes(calls);
    jest.mocked(goalApi.getAiComparison).mockResolvedValueOnce(result);
    await fireEvent.press(retry);
    expect(screen.getByText("United vs City")).toBeTruthy();
    expect(goalApi.requestAiComparison).toHaveBeenCalledTimes(1);
  });
});
