import {
  ApiRequestError,
  type AiComparisonResponse,
  type FootballPlayerProfile,
  type FootballTeamProfile,
} from "@goal-app/api-client";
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
    getFootballTeam: jest.fn(),
    getFootballPlayer: jest.fn(),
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
  "match/[fixtureId]": () => <Text>Match {useLocalSearchParams().fixtureId}</Text>,
};
function teamProfile(id: number): FootballTeamProfile {
  const team = {
    id,
    name: id === 1 ? "United" : "City",
    shortCode: null,
    imageUrl: null,
    founded: null,
  };
  const fixtures = ["FT", "FT", "AET", "FT", "PEN", "FT", "NS", "2H"].map((code, i) => ({
    id: id * 10 + i,
    name: team.name + " match " + i,
    startsAt: new Date(Date.UTC(2026, 11, 9 + i, 18)).toISOString(),
    state: { code, name: code, id: 1 },
    homeScore: i === 4 ? null : 0,
    awayScore: i,
    participants: [],
    seasonId: 62,
    league: { id: 1, imageUrl: null, name: "Premier League" },
    isLive: code === "2H",
  }));
  return { team, fixtures };
}
function playerProfile(id: number): FootballPlayerProfile {
  return {
    player: { id, displayName: id === 4 ? "Alice" : "Bob", imageUrl: null, dateOfBirth: null },
    recentFixtures:
      id === 5
        ? []
        : [
            {
              fixtureId: 77,
              fixtureName: "United v City",
              startsAt: "2026-10-18T20:00:00Z",
              jerseyNumber: 0,
              teamId: 1,
              teamName: "United",
              participation: "substitute",
              goals: 0,
              assists: null,
              minutes: 12,
              rating: 7.1,
            },
            {
              fixtureId: 76,
              fixtureName: "United v Villa",
              startsAt: "2026-10-17T20:00:00Z",
              jerseyNumber: null,
              teamId: 1,
              participation: "unused",
            },
          ],
  };
}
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
    jest
      .mocked(goalApi.getFootballTeam)
      .mockReset()
      .mockImplementation(async (id) => teamProfile(id));
    jest
      .mocked(goalApi.getFootballPlayer)
      .mockReset()
      .mockImplementation(async (id) => playerProfile(id));
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it("shows public, ordered recent results for both teams, with actual Bangkok dates and links without an AI request", async () => {
    mockMember = null;
    const screen = await chooseTeams();
    expect(screen.getByText(/ฝั่ง A · United/)).toBeTruthy();
    expect(screen.getByText(/ฝั่ง B · City/)).toBeTruthy();
    expect(screen.getAllByText(/^United match/).map((node) => node.props.children)).toEqual(
      [5, 4, 3, 2, 1].map((id) => "United match " + id),
    );
    expect(screen.getAllByText(/15 ธ.ค. 2569/)).toHaveLength(2);
    expect(screen.getAllByText("0–5")).toHaveLength(2);
    expect(screen.getAllByText("PEN")).toHaveLength(2);
    expect(goalApi.requestAiComparison).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("City match 3"));
    expect(screen.getByText("Match 23")).toBeTruthy();
  });
  it("retains the other team's results during independent retry and after AI failure", async () => {
    jest.mocked(goalApi.getFootballTeam).mockRejectedValueOnce(new Error("offline"));
    jest
      .mocked(goalApi.requestAiComparison)
      .mockRejectedValueOnce(new ApiRequestError("down", 503));
    const screen = await chooseTeams();
    expect(screen.getByText("City match 5")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "ลองโหลดโปรไฟล์ A อีกครั้ง" }));
    expect(goalApi.getFootballTeam).toHaveBeenCalledTimes(3);
    expect(screen.getByText("United match 5")).toBeTruthy();
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(screen.getByText(/AI ไม่พร้อมใช้งาน/)).toBeTruthy();
    expect(screen.getByText("City match 5")).toBeTruthy();
    expect(screen.getByText("United match 5")).toBeTruthy();
  });
  it("keeps real player evidence separate from the AI language and handles incomplete data without assuming zero", async () => {
    jest
      .mocked(goalApi.getFootballPlayer)
      .mockResolvedValueOnce({ ...playerProfile(4), fixturesIncomplete: true });
    const screen = await start("/compare?entityType=player&language=en");
    await fireEvent.press(screen.getAllByText("Alice")[0]!);
    expect(screen.getByText("United v City")).toBeTruthy();
    expect(screen.getByText(/#0.*Substitute/)).toBeTruthy();
    expect(screen.getByText(/12 min · 0 goals · Rating 7.1/)).toBeTruthy();
    expect(screen.queryByText(/0 assists|0 min/)).toBeNull();
    expect(screen.getByText(/Unused substitute/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Bob"));
    expect(screen.getByText("No recent matches")).toBeTruthy();
    expect(screen.getByText(/Some matches may be missing/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Retry profile A" }));
    expect(screen.queryByText(/Some matches may be missing/)).toBeNull();
    jest.mocked(goalApi.getAiComparison).mockResolvedValueOnce({
      ...result,
      entityType: "player",
      leftId: 4,
      rightId: 5,
      language: "en",
    });
    await fireEvent.press(screen.getByText("COMPARE"));
    expect(goalApi.requestAiComparison).toHaveBeenCalledWith({
      entityType: "player",
      leftId: 4,
      rightId: 5,
      language: "en",
    });
    expect(screen.getByText("United vs City")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "ไทย" }));
    expect(screen.getByText(/ลงสำรอง/)).toBeTruthy();
    expect(screen.queryByText("United vs City")).toBeNull();
    expect(goalApi.getFootballPlayer).toHaveBeenCalledTimes(3);
    expect(goalApi.requestAiComparison).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("United v City"));
    expect(screen.getByText("Match 77")).toBeTruthy();
  });
  it("aborts a replaced profile and ignores its late response", async () => {
    let finish!: (value: FootballTeamProfile) => void;
    const teams = jest.mocked(goalApi.getFootballTeam);
    teams.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const screen = await start();
    await fireEvent.press(screen.getAllByText("United")[0]!);
    const signal = teams.mock.lastCall?.[1]?.signal;
    await fireEvent.changeText(screen.getByLabelText("ค้นหาทีม A"), "City");
    await advance();
    await fireEvent.press(screen.getAllByText("City")[0]!);
    expect(signal?.aborted).toBe(true);
    await act(async () => finish(teamProfile(1)));
    expect(screen.queryByText("United match 5")).toBeNull();
    expect(screen.getByText("City match 5")).toBeTruthy();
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
  it.each(["saved", "provider"] as const)(
    "keeps the %s catalog on next, retry and previous until the query changes",
    async (source) => {
      const screen = await start();
      const search = screen.getByLabelText("ค้นหาทีม A");
      const list = jest.mocked(goalApi.listFootballComparisonOptions);
      const first = {
        data: [
          {
            entityType: "team" as const,
            id: 4,
            name: "United FC",
            founded: null,
            imageUrl: null,
            shortCode: null,
          },
        ],
        generatedAt: "2026-12-30T00:00:00Z",
        hasMore: true,
        page: 1,
        perPage: 6,
        query: "United",
        source,
      };
      list.mockResolvedValueOnce(first);
      await fireEvent.changeText(search, "United");
      await advance();
      expect(screen.getByText("United FC")).toBeTruthy();
      expect(Boolean(screen.queryByText(/ข้อมูลที่บันทึกไว้/))).toBe(source === "saved");
      list.mockRejectedValueOnce(new Error("offline"));
      await fireEvent.press(screen.getAllByText("ถัดไป")[0]!);
      await advance();
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2, source, q: "United" });
      list.mockResolvedValueOnce({ ...first, page: 2, hasMore: false, message: "คำแนะนำจากระบบ" });
      await fireEvent.press(screen.getByText(/ค้นหาไม่สำเร็จ · ลองใหม่/));
      await advance();
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2, source, q: "United" });
      expect(screen.getByText("คำแนะนำจากระบบ")).toBeTruthy();
      list.mockResolvedValueOnce(first);
      await fireEvent.press(screen.getAllByText("ก่อนหน้า")[0]!);
      await advance();
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 1, source, q: "United" });
      await fireEvent.changeText(search, "Villa");
      await advance();
      expect(list.mock.calls.at(-1)?.[0]?.source).toBeUndefined();
      expect(screen.queryByText(/ข้อมูลที่บันทึกไว้/)).toBeNull();
      expect(screen.getByText("Villa")).toBeTruthy();
    },
  );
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
