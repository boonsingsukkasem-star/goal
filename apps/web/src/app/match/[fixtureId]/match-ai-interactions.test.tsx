// @vitest-environment jsdom
import {
  ApiRequestError,
  type AiMatchAnalysisResponse,
  type FootballFixtureDetail,
} from "@goal-app/api-client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { MatchWorkspace } from "./match-workspace";

const api = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn(), auth: vi.fn() }));
vi.mock("@/lib/api-browser", () => ({
  configureGoalBrowserApi: () => ({
    auth: {
      onAuthStateChange: api.auth,
    },
  }),
}));
vi.mock("@goal-app/api-client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requestAiMatchAnalysis: api.request,
  getAiMatchAnalysis: api.read,
}));

const fixture: FootballFixtureDetail = {
  id: 42,
  name: "Home vs Away",
  startsAt: "2026-09-18T18:30:00.000Z",
  state: { id: 1, code: "NS", name: "Not Started" },
  isLive: false,
  homeScore: null,
  awayScore: null,
  league: { id: 82, name: "Bundesliga", imageUrl: null },
  seasonId: 1,
  stage: null,
  round: null,
  participants: [],
  events: [],
  formations: [],
  lineups: [],
  momentum: [],
  resultInfo: null,
  scores: [],
  statistics: [],
  lengthMinutes: 90,
};
const empty: AiMatchAnalysisResponse = {
  fixtureId: 42,
  status: null,
  updatedAt: null,
  analysis: null,
};
const side = { formation: "4-4-2", style: "Play", weaknesses: [], strengths: [] };
const done: AiMatchAnalysisResponse = {
  fixtureId: 42,
  status: "completed",
  updatedAt: "2026-10-02T03:10:00Z",
  analysis: {
    fixtureId: 42,
    language: "th",
    model: "model",
    promptVersion: "v1",
    generatedAt: "2026-10-02T03:10:00Z",
    sourceUpdatedAt: "2026-10-02T03:00:00Z",
    confidence: 0.7,
    momentum: [],
    playerRatings: [],
    summary: { headline: "Match insight", short: "Scoreline", keyMoments: [] },
    explanation: { whyResult: "Context", decidingFactors: ["Form"] },
    tactical: { home: side, away: side, changes: [] },
  },
};
let root: Root;
beforeEach(() => {
  api.auth.mockReset().mockImplementation((listener) => {
    listener("INITIAL_SESSION", { user: { id: "fan-a" } });
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  api.read.mockReset().mockResolvedValue(done);
  api.request.mockReset().mockResolvedValue({ fixtureId: 42, quotaRemaining: 0, status: "queued" });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(initialAi: AiMatchAnalysisResponse | null = empty) {
  await act(async () => root.render(<MatchWorkspace fixture={fixture} initialAi={initialAi} />));
  const tab = [...document.querySelectorAll('[role="tab"]')].find((node) =>
    node.textContent?.includes("AI Tactics"),
  )!;
  await act(async () => {
    tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
}
it("offers a read-only retry when the initial match analysis could not be loaded", async () => {
  await mount(null);
  expect(document.body.textContent).toContain("โหลดบทวิเคราะห์ไม่ได้");
  await submit();
  expect(api.request).not.toHaveBeenCalled();
  expect(api.read).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Match insight");
});

it("can start an analysis if a read retry confirms there is no existing job", async () => {
  await mount(null);
  api.read.mockResolvedValueOnce(empty);
  await submit();
  expect(api.request).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("โหลดบทวิเคราะห์ไม่ได้");
  await submit();
  expect(api.request).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Match insight");
});

it("hides provisional quota if automatic refresh confirms an outage before polling finishes", async () => {
  await mount();
  api.read.mockImplementationOnce(() => new Promise(() => {}));
  await submit();
  await act(async () =>
    root.render(
      <MatchWorkspace
        fixture={fixture}
        initialAi={{
          ...empty,
          status: "failed",
          failureReason: "service_unavailable",
          updatedAt: "2026-10-02T03:14:00Z",
        }}
      />,
    ),
  );
  expect(document.body.textContent).toContain("บริการ AI ไม่พร้อมใช้งานชั่วคราว");
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  expect(api.read.mock.calls[0]![2].signal.aborted).toBe(true);
  expect(api.read).toHaveBeenCalledOnce();
  await act(async () =>
    root.render(
      <MatchWorkspace
        fixture={fixture}
        initialAi={{
          ...done,
          updatedAt: "2026-10-02T03:15:00Z",
        }}
      />,
    ),
  );
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
});

async function submit() {
  const button = document.querySelector<HTMLButtonElement>(
    '[role="tabpanel"][data-state="active"] button',
  );
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
}

it("aborts a hung match POST at 30 seconds, ignores late responses and allows manual recovery", async () => {
  await mount();
  let accept!: (value: unknown) => void;
  api.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      }),
  );
  await submit();
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(document.body.textContent).toContain("ยังยืนยันไม่ได้ว่าระบบได้รับคำขอ");
  expect(api.request.mock.calls[0]![2].signal.aborted).toBe(true);
  await act(async () => accept({ fixtureId: 42, quotaRemaining: 99 }));
  expect(api.read).not.toHaveBeenCalled();
  expect(api.request).toHaveBeenCalledOnce();
  await submit();
  expect(document.body.textContent).toContain("Match insight");
});

it("ignores a late match POST even when the original account signs back in", async () => {
  await mount();
  let accept!: (value: unknown) => void;
  api.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      }),
  );
  await submit();
  const session = api.auth.mock.calls[0]![0];
  await act(async () => session("SIGNED_OUT", null));
  await act(async () => session("SIGNED_IN", { user: { id: "fan-a" } }));
  await act(async () => accept({ fixtureId: 42, quotaRemaining: 99 }));
  expect(api.read).not.toHaveBeenCalled();
  expect(api.request.mock.calls[0]![2].signal.aborted).toBe(true);
  expect(document.body.textContent).not.toContain("99 ครั้ง");
  await submit();
  expect(document.body.textContent).toContain("Match insight");
});

it("can inspect an unresponsive request again without a second POST", async () => {
  await mount();
  api.read.mockImplementationOnce(() => new Promise(() => {}));
  await submit();
  expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 0 ครั้ง ณ เวลาส่งคำขอ");
  await act(async () => vi.advanceTimersByTimeAsync(180_000));
  expect(api.read.mock.calls[0]![2].signal.aborted).toBe(true);
  expect(document.body.textContent).toContain("ตรวจสอบผลอีกครั้ง");
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  await submit();
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  expect(api.request).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Match insight");
});

it("dates the previous analysis during refresh and reports a temporary outage without stale quota", async () => {
  await mount(done);
  api.read.mockResolvedValueOnce({ ...done, status: "running" }).mockResolvedValueOnce({
    ...done,
    status: "failed",
    failureReason: "service_unavailable",
    updatedAt: "2026-10-02T03:14:00Z",
  });
  await submit();
  expect(document.body.textContent).toContain("Match insight");
  expect(document.body.textContent).toContain("10:10");
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(document.body.textContent).toContain("บริการ AI ไม่พร้อมใช้งานชั่วคราว");
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
});

it("offers sign-in after the POST session expires", async () => {
  await mount();
  api.request.mockRejectedValueOnce(new ApiRequestError("expired", 401));
  await submit();
  expect(document.querySelector('a[href="/login?next=/match/42"]')).not.toBeNull();
});

it("offers sign-in when the session expires while checking a job", async () => {
  await mount();
  api.read.mockRejectedValueOnce(new ApiRequestError("expired", 401));
  await submit();
  expect(document.querySelector('a[href="/login?next=/match/42"]')).not.toBeNull();
  expect(api.read).toHaveBeenCalledOnce();
});

it("stops on a missing fixture rather than polling for three minutes", async () => {
  await mount();
  api.read.mockRejectedValue(new ApiRequestError("private", 404));
  await submit();
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(api.read).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("ไม่พบแมตช์นี้");
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
});

it("clears the successful submission balance on account change", async () => {
  await mount();
  await submit();
  expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 0 ครั้ง ณ เวลาส่งคำขอ");
  await act(async () => api.auth.mock.calls[0]![0]("SIGNED_IN", { user: { id: "fan-b" } }));
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
});

it.each([429, 503])("clears the previous submission balance after POST %i", async (status) => {
  await mount();
  await submit();
  api.request.mockRejectedValueOnce(new ApiRequestError("failed", status));
  await submit();
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
});

it("clears the provisional balance on failed generation", async () => {
  await mount();
  api.read.mockResolvedValueOnce({
    ...empty,
    status: "failed",
    failureReason: "generation_failed",
    updatedAt: done.updatedAt,
  });
  await submit();
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
});
