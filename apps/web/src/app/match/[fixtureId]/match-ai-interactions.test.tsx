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
import MatchPage from "./page";

const api = vi.hoisted(() => ({
  request: vi.fn(),
  read: vi.fn(),
  auth: vi.fn(),
  getSession: vi.fn(),
  serverRead: vi.fn(),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("./live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/components/community/use-community-user", () => ({ useCommunityUser: () => null }));
vi.mock("@/components/news/reload-news", () => ({ ReloadNews: () => null }));
vi.mock("@/lib/api", () => ({
  goalApi: () => ({
    getFootballFixture: async () => fixture,
    getAiMatchAnalysis: api.serverRead,
    listMatchRelatedNews: async () => ({ data: [] }),
  }),
}));
vi.mock("@/lib/api-browser", () => ({
  configureGoalBrowserApi: () => ({
    auth: {
      getSession: api.getSession,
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
  api.getSession
    .mockReset()
    .mockResolvedValue({ data: { session: { user: { id: "fan-a" }, access_token: "first" } } });
  window.history.replaceState(null, "", "/match/42");
  api.serverRead.mockReset().mockResolvedValue(empty);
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
const analysisId = "0198b135-d9d0-7000-8000-000000000007";
const aiUrl = "/match/42?tab=ai&language=en&analysisId=" + analysisId;
const enDone = { ...done, analysis: { ...done.analysis!, language: "en" as const } };
const loginLink = () => document.querySelector<HTMLAnchorElement>('a[href^="/login?next="]');

async function openMatch(url: string) {
  window.history.replaceState(null, "", url);
  await act(async () =>
    root.render(
      await MatchPage({
        params: Promise.resolve({ fixtureId: "42" }),
        searchParams: Promise.resolve(
          Object.fromEntries(new URL(window.location.href).searchParams),
        ),
      }),
    ),
  );
}

it("keeps Follow login, reload and AI links on the tab actually selected", async () => {
  api.auth.mockImplementation((listener) => {
    listener("INITIAL_SESSION", null);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  api.serverRead.mockResolvedValueOnce(enDone);
  await openMatch(aiUrl + "&newsLanguage=th");
  const follow = () =>
    [...document.links].find((a) => a.textContent === "Sign in to follow and cheer")!;
  for (const [label, target] of [
    ["Stats", "/match/42?tab=stats&language=en&newsLanguage=th"],
    ["Lineups", "/match/42?tab=lineups&language=en&newsLanguage=th"],
    ["Overview", "/match/42?language=en&newsLanguage=th"],
    ["AI Tactics", aiUrl + "&newsLanguage=th"],
  ] as const) {
    const tab = [...document.querySelectorAll('[role="tab"]')].find((node) =>
      node.textContent?.includes(label),
    )!;
    await act(async () => {
      tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(new URL(follow().href).searchParams.get("next")).toBe(target);
    expect(window.location.pathname + window.location.search).toBe(target);
    expect(
      document.querySelector('a[aria-current="page"][href*="related-news"]')?.getAttribute("href"),
    ).toBe(target + "#related-news");
    expect(
      document.querySelector('a[href*="related-news"]:not([aria-current])')?.getAttribute("href"),
    ).toBe(target.replace("&newsLanguage=th", "") + "#related-news");
    if (label === "AI Tactics")
      expect(new URL(loginLink()!.href).searchParams.get("next")).toBe(target);
  }
  expect(api.request).not.toHaveBeenCalled();
  expect(api.serverRead).toHaveBeenCalledTimes(1);
});

it.each(["1e2", "0x2a", "042", "42.0", "9007199254740992"])(
  "rejects non-canonical match ID %s before loading match data",
  async (fixtureId) => {
    await expect(
      MatchPage({ params: Promise.resolve({ fixtureId }), searchParams: Promise.resolve({}) }),
    ).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(api.serverRead).not.toHaveBeenCalled();
  },
);
it("opens a notified English analysis directly and preserves the exact destination through login", async () => {
  api.auth.mockImplementation((listener) => {
    listener("INITIAL_SESSION", null);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  api.serverRead.mockResolvedValueOnce(enDone);
  await openMatch(aiUrl);
  expect(api.serverRead).toHaveBeenCalledWith(
    42,
    { language: "en", analysisId },
    expect.objectContaining({ signal: expect.anything() }),
  );
  expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain(
    "AI Tactics",
  );
  expect(document.body.textContent).toContain("Match insight");
  expect(loginLink()?.getAttribute("href")).toBe("/login?next=" + encodeURIComponent(aiUrl));
  expect(api.request).not.toHaveBeenCalled();
});

it("shows AI momentum in time order with verified teams and no fabricated scores", async () => {
  const team = { id: 19, name: "United", imageUrl: null, shortCode: null, founded: null };
  const participants = [
    { location: "away" as const, team: { ...team, id: 22, name: "City" }, winner: null },
    { location: "home" as const, team, winner: null },
  ];
  const momentum = [
    { minute: 75, intensity: 84, teamId: 22, explanation: "Late surge" },
    { minute: 10, intensity: 0, teamId: 19, explanation: "Slow start" },
    { minute: 50, intensity: 98, teamId: 444, explanation: "Unconfirmed side" },
    { minute: 51, intensity: 44, teamId: null, explanation: "Midfield reset" },
  ];
  await act(async () =>
    root.render(
      <MatchWorkspace
        fixture={{ ...fixture, participants }}
        initialAi={{ ...enDone, analysis: { ...enDone.analysis, momentum } }}
        initialTab="ai"
        language="en"
      />,
    ),
  );
  const observations = document.querySelector('[aria-label="AI observations"]')!;
  const rows = Array.from(observations.querySelectorAll("li"), (row) => row.textContent);
  expect(rows[0]).toContain("10′ · United · 0/100");
  expect(rows[1]).toContain("Unconfirmed side");
  expect(rows[2]).toContain("Midfield reset");
  expect(rows[3]).toContain("75′ · City · 84/100");
  expect(document.body.textContent).not.toMatch(
    /98\/100|44\/100|Not enough data to estimate momentum/,
  );
  expect(document.body.textContent?.match(/City · 84\/100/g)).toHaveLength(2);
  expect(api.request).not.toHaveBeenCalled();
});
it("shows key moments and all verified AI ratings linked to the English profiles", async () => {
  const lineups = Array.from({ length: 11 }, (_, i) => ({
    teamId: 7,
    playerId: 300 + i,
    playerName: "Squad player " + (i + 1),
    id: 300 + i,
    jerseyNumber: i + 1,
    positionId: null,
    formationField: null,
    formationPosition: null,
    typeId: i === 0 ? 12 : 11,
  }));
  const playerStatistics = [
    {
      playerId: 511,
      teamId: 7,
      playerName: "Verified scorer",
      jerseyNumber: null,
      minutes: 58,
      goals: 1,
      assists: 0,
      shotsOnTarget: 2,
      saves: null,
      rating: 9.2,
    },
  ];
  const playerRatings = [...lineups, ...playerStatistics].map(({ teamId, playerId }) => ({
    teamId,
    playerId,
    playerName: "AI label",
    rating: 7.5,
    reasons: ["Created a chance"],
  }));
  playerRatings.push({ ...playerRatings[0]!, playerId: 500, playerName: "Unknown player" });
  const analysis = {
    ...enDone.analysis,
    playerRatings,
    summary: { ...enDone.analysis.summary, keyMoments: ["Equalizer after the break"] },
  };
  await act(async () =>
    root.render(
      <MatchWorkspace
        fixture={{
          ...fixture,
          participants: [
            {
              location: "home" as const,
              team: { id: 7, name: "Home", shortCode: null, imageUrl: null, founded: null },
              winner: null,
            },
          ],
          lineups,
          playerStatistics,
          state: { code: "FT", id: 5, name: "Finished" },
        }}
        initialAi={{ ...enDone, analysis }}
        initialTab="ai"
        language="en"
      />,
    ),
  );
  expect(document.body.textContent).toContain("Equalizer after the break");
  const ratings = document.querySelector('[aria-label="AI player ratings"]')!;
  expect(ratings.querySelectorAll("a")).toHaveLength(11);
  expect(ratings.querySelector('a[href="/player/310?language=en"]')?.textContent).toContain(
    "Squad player 11",
  );
  expect(ratings.textContent).toContain("7.5");
  expect(ratings.textContent).toContain("Created a chance");
  expect(ratings.querySelector('a[href="/player/511?language=en"]')?.textContent).toContain(
    "Verified scorer",
  );
  expect(ratings.querySelector('a[href="/player/300?language=en"]')).toBeNull();
  expect(ratings.textContent).not.toContain("Unknown player");
  expect(api.request).not.toHaveBeenCalled();
});
it("explains an empty analysis after switching tabs and checks the latest result after a lost response", async () => {
  await mount(empty);
  expect(document.body.textContent).toContain("ยังไม่มีบทวิเคราะห์ในภาษานี้");
  expect(api.request).not.toHaveBeenCalled();
  api.request.mockRejectedValueOnce(new TypeError("fetch failed"));
  await submit();
  expect(document.body.textContent).toContain("ยังยืนยันไม่ได้ว่าระบบได้รับคำขอ");
  expect(document.body.textContent).toContain("ตรวจสอบผลอีกครั้ง");
  await submit();
  expect(api.request).toHaveBeenCalledOnce();
  expect(api.read).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Match insight");
});
it("explains an empty result in the requested language without creating a job", async () => {
  await openMatch("/match/42?tab=ai&language=en");
  expect(api.serverRead.mock.lastCall?.[1]).toEqual({ language: "en" });
  expect(document.body.textContent).toContain("No analysis in this language yet");
  expect(document.body.textContent).toContain("Analyze this match");
  expect(document.querySelector('[role="tabpanel"][data-state="active"]')?.textContent).not.toMatch(
    /[ก-๙]/,
  );
  await openMatch("/match/42?tab=ai");
  expect(document.body.textContent).toContain("ยังไม่มีบทวิเคราะห์ในภาษานี้");
  expect(api.request).not.toHaveBeenCalled();
});

it.each(["missing", "not-found", "invalid"])(
  "offers a read-only path to latest when a pinned analysis is %s",
  async (reason) => {
    if (reason === "not-found")
      api.serverRead.mockRejectedValueOnce(new ApiRequestError("gone", 404));
    await openMatch(reason === "invalid" ? aiUrl.replace(analysisId, "bad") : aiUrl);
    if (reason === "invalid") expect(api.serverRead).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("The linked analysis was not found");
    const latest = [...document.links].find((link) =>
      link.textContent?.includes("View latest analysis"),
    );
    expect(latest?.getAttribute("href")).toBe("/match/42?tab=ai&language=en");
    api.serverRead.mockResolvedValueOnce(enDone);
    await openMatch(latest!.getAttribute("href")!);
    expect(api.serverRead.mock.lastCall?.[1]).toEqual({ language: "en" });
    expect(document.body.textContent).toContain("Match insight");
    expect(api.request).not.toHaveBeenCalled();
  },
);

it("does not return to AI when a reservation is accepted after switching to stats", async () => {
  api.serverRead.mockResolvedValueOnce(enDone);
  await openMatch(aiUrl + "&newsLanguage=th");
  let finish!: (value: unknown) => void;
  api.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await submit();
  const stats = [...document.querySelectorAll('[role="tab"]')].find((node) =>
    node.textContent?.includes("Stats"),
  )!;
  await act(async () => {
    stats.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  await act(async () => finish({ fixtureId: 42, quotaRemaining: 3, status: "queued" }));
  expect(window.location.search).toBe("?tab=stats&language=en&newsLanguage=th");
  expect(api.request).toHaveBeenCalledOnce();
});

it("polls the linked analysis, then follows latest in the same language after a new reservation", async () => {
  api.serverRead.mockResolvedValueOnce({ ...empty, status: "queued" });
  api.read.mockResolvedValueOnce(enDone).mockResolvedValueOnce({
    ...enDone,
    updatedAt: "2026-10-02T03:11:00Z",
    analysis: {
      ...enDone.analysis,
      summary: { ...enDone.analysis.summary, headline: "Fresh analysis" },
    },
  });
  await openMatch(aiUrl);
  expect(api.read.mock.lastCall?.[1]).toEqual({ language: "en", analysisId });
  expect(document.body.textContent).toContain("Match insight");
  await submit();
  expect(api.request.mock.lastCall?.[1]).toEqual({ language: "en" });
  expect(api.read.mock.lastCall?.[1]).toEqual({ language: "en" });
  expect(document.body.textContent).toContain("Fresh analysis");
  expect(window.location.search).toBe("?tab=ai&language=en");
});

it("retries a transient failure against the pinned ID, never creating a job", async () => {
  api.serverRead.mockRejectedValueOnce(new Error("offline"));
  api.read.mockResolvedValueOnce(enDone);
  await openMatch(aiUrl);
  expect(document.body.textContent).toContain("Could not load analysis");
  await submit();
  expect(api.read.mock.lastCall?.[1]).toEqual({ language: "en", analysisId });
  expect(api.request).not.toHaveBeenCalled();
});

it.each(["missing", "not-found", "failed"])(
  "keeps a GET-only latest link if a pinned poll ends %s",
  async (reason) => {
    api.serverRead.mockResolvedValueOnce({ ...empty, status: "queued", updatedAt: done.updatedAt });
    if (reason === "not-found") api.read.mockRejectedValueOnce(new ApiRequestError("gone", 404));
    else
      api.read.mockResolvedValueOnce(
        reason === "missing"
          ? empty
          : {
              ...empty,
              status: "failed",
              updatedAt: "2026-10-02T03:15:00Z",
              failureReason: "service_unavailable",
            },
      );
    await openMatch(aiUrl);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(api.read).toHaveBeenCalledOnce();
    const latest = [...document.links].find((link) =>
      link.textContent?.includes("View latest analysis"),
    );
    expect(latest?.getAttribute("href")).toBe("/match/42?tab=ai&language=en");
    expect(api.request).not.toHaveBeenCalled();
  },
);

it("does not replace a pinned result when a fresh request is rejected", async () => {
  api.serverRead.mockResolvedValueOnce(enDone);
  api.request.mockRejectedValueOnce(new ApiRequestError("daily limit", 429));
  await openMatch(aiUrl);
  await submit();
  expect(document.body.textContent).toContain("Match insight");
  expect(window.location.pathname + window.location.search).toBe(aiUrl);
  expect(api.read).not.toHaveBeenCalled();
});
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
  expect(loginLink()?.getAttribute("href")).toBe(
    "/login?next=" + encodeURIComponent("/match/42?tab=ai&language=th"),
  );
});

it("offers sign-in when the session expires while checking a job", async () => {
  await mount();
  api.read.mockRejectedValueOnce(new ApiRequestError("expired", 401));
  await submit();
  expect(loginLink()?.getAttribute("href")).toBe(
    "/login?next=" + encodeURIComponent("/match/42?tab=ai&language=th"),
  );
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

it("does not spend another account's quota when the cookie changes silently", async () => {
  await mount();
  api.getSession.mockResolvedValueOnce({
    data: { session: { user: { id: "fan-b" }, access_token: "next" } },
  });
  await submit();
  expect(api.request).not.toHaveBeenCalled();
  expect(document.querySelector('a[href^="/login?next="]')).not.toBeNull();
});
