import { ApiRequestError, type AiMatchAnalysisResponse } from "@goal-app/api-client";
import { beforeEach, afterEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, renderRouter } from "expo-router/testing-library";
import { Text } from "react-native";

import { AiMatchPanel } from "@/components/match/ai-match-panel";
import { goalApi } from "@/lib/api";

jest.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ session: { user: { id: "member" } } }),
}));
jest.mock("@/lib/api", () => ({
  goalApi: { getAiMatchAnalysis: jest.fn(), requestAiMatchAnalysis: jest.fn() },
}));
const empty = { fixtureId: 42, status: null, analysis: null, updatedAt: null };
const tactical = { formation: "4-4-2", strengths: [], weaknesses: [], style: "Short passes" };
const generatedAt = "2026-12-30T12:00:00Z";
const previous: NonNullable<AiMatchAnalysisResponse["analysis"]> = {
  fixtureId: 42,
  generatedAt,
  language: "th",
  model: "test",
  promptVersion: "1",
  sourceUpdatedAt: generatedAt,
  confidence: 0.6,
  explanation: { decidingFactors: ["Possession"], whyResult: "Explanation" },
  momentum: [],
  playerRatings: [],
  summary: { headline: "Previous analysis", short: "Passing", keyMoments: [] },
  tactical: { home: tactical, away: tactical, changes: [] },
};

const routes = { index: () => <AiMatchPanel fixtureId={42} />, auth: () => <Text>LOGIN</Text> };
const read = jest.mocked(goalApi.getAiMatchAnalysis);
const request = jest.mocked(goalApi.requestAiMatchAnalysis);

describe("AI match companion", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    read.mockReset().mockResolvedValue(empty);
    request.mockReset().mockResolvedValue({ fixtureId: 42, status: "queued", quotaRemaining: 0 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it("marks the older answer while queued and after a service failure, clearing provisional quota", async () => {
    const screen = await renderRouter(routes);
    const queued = {
      ...empty,
      analysis: previous,
      updatedAt: generatedAt,
      status: "queued" as const,
    };
    const failed = {
      ...queued,
      status: "failed" as const,
      failureReason: "service_unavailable" as const,
    };
    read.mockResolvedValueOnce(queued).mockResolvedValueOnce(failed);
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(screen.getByText(/คงเหลือ 0/)).toBeTruthy();
    expect(screen.getByText(/ผลก่อนหน้า.*30 ธ.ค. 2569/)).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(5000));
    expect(screen.getByText("Previous analysis")).toBeTruthy();
    expect(screen.getByText(/ไม่พร้อมใช้งาน.*ลองอีกครั้งภายหลัง/)).toBeTruthy();
    expect(screen.queryByText(/คงเหลือ|ตรวจสอบผลอีกครั้ง/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([401, 404, 429, 503])(
    "maps request error %i to useful feedback without exposing the API body",
    async (status) => {
      const screen = await renderRouter(routes);
      request.mockRejectedValueOnce(new ApiRequestError("PRIVATE", status));
      await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
      expect(
        screen.getByText(
          status === 401
            ? /เข้าสู่ระบบใหม่/
            : status === 404
              ? /ไม่พบการแข่งขัน/
              : status === 429
                ? /ใช้สิทธิ์.*ครบ/
                : /ไม่พร้อมใช้งาน/,
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/PRIVATE/)).toBeNull();
      if (status === 401) {
        await fireEvent.press(screen.getByText(/เข้าสู่ระบบใหม่/));
        expect(screen.getByText("LOGIN")).toBeTruthy();
      }
    },
  );
  it("bounds a hung submission without automatically repeating a request", async () => {
    request.mockReturnValueOnce(new Promise(() => undefined));
    const screen = await renderRouter(routes);
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    const signal = request.mock.lastCall?.[2]?.signal;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.getByText(/ยืนยันคำขอวิเคราะห์ไม่ได้/)).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("distinguishes a failed job from a broken read", async () => {
    read.mockResolvedValueOnce({ ...empty, status: "failed" });
    const screen = await renderRouter(routes);
    expect(screen.getByText(/วิเคราะห์ไม่สำเร็จ/)).toBeTruthy();
    expect(screen.queryByText(/ตรวจสอบผลอีกครั้ง/)).toBeNull();
    await fireEvent.press(screen.getByText("วิเคราะห์เกมนี้"));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
