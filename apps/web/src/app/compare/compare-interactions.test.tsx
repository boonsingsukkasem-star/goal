// @vitest-environment jsdom
import { ApiRequestError } from "@goal-app/api-client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiComparePanel } from "./ai-compare-panel";
import ComparePage from "./page";
import { authReturnPath } from "@/lib/auth/return-path";
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("@/lib/api", () => ({
  goalApi: () => ({
    listFootballComparisonOptions: api.list,
    getFootballTeam: api.profile,
    getFootballPlayer: api.profile,
  }),
}));

const api = vi.hoisted(() => ({
  list: vi.fn(),
  profile: vi.fn(),
  request: vi.fn(),
  read: vi.fn(),
  auth: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock("@/lib/api-browser", () => ({
  configureGoalBrowserApi: () => ({
    auth: { getSession: api.getSession, onAuthStateChange: api.auth },
  }),
}));
vi.mock("@goal-app/api-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listFootballComparisonOptions: api.list,
  getFootballPlayer: api.profile,
  getFootballTeam: api.profile,
  requestAiComparison: api.request,
  getAiComparison: api.read,
}));

const players = ["First Player", "Second Player"].map((displayName, index) => ({
  id: index + 1,
  displayName,
  entityType: "player" as const,
  imageUrl: null,
  dateOfBirth: null,
}));
const comparisonId = "33b20524-43d8-47e6-b99d-0ba2b0094ea3";
const done = {
  status: "completed",
  comparisonId,
  entityType: "player",
  leftId: 1,
  rightId: 2,
  language: "th",
  updatedAt: "2026-12-30T13:00:00Z",
  result: {
    headline: "Private verdict",
    verdict: "Analysis",
    dimensions: [],
    caveats: [],
    confidence: 0.7,
  },
};
let root: Root;
let session: (event: string, session: { user: { id: string } }) => void;

beforeEach(() => {
  api.getSession
    .mockReset()
    .mockResolvedValue({ data: { session: { user: { id: "fan-a" }, access_token: "first" } } });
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
  Element.prototype.scrollIntoView = vi.fn();
  api.auth.mockImplementation((listener) => {
    session = listener;
    listener("INITIAL_SESSION", { user: { id: "fan-a" } });
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  api.list.mockReset().mockResolvedValue({ data: players, hasMore: false, page: 1 });
  api.profile.mockReset().mockImplementation(async (id: number) => ({
    player: players.find((player) => player.id === id),
    recentFixtures: [],
  }));
  api.request.mockReset().mockResolvedValue({ comparisonId, status: "queued", quotaRemaining: 2 });
  api.read.mockReset().mockResolvedValue(done);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

async function mount(restore = true) {
  if (restore)
    sessionStorage.setItem(
      "goal.pending-comparison",
      JSON.stringify({
        left: players[0],
        right: players[1],
        savedAt: Date.now(),
      }),
    );
  await act(async () =>
    root.render(<AiComparePanel initialItems={players} initialHasMore initialSource="saved" />),
  );
}

async function submit() {
  const button = document.querySelector<HTMLButtonElement>('button[type="submit"]');
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
}

describe("comparison interactions", () => {
  async function openLink(params: Record<string, string | string[]>) {
    await act(async () =>
      root.render(await ComparePage({ searchParams: Promise.resolve(params) })),
    );
  }
  const teamProfile = (id: number) => ({
    team: { id, name: "Club " + id, imageUrl: null, founded: null, shortCode: null },
    fixtures: [],
  });
  it("keeps the empty English team picker through email login and localizes profile search", async () => {
    api.auth.mockImplementationOnce((listener) => {
      listener("INITIAL_SESSION", null);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    await openLink({ language: "en" });
    expect(document.querySelector("main")?.lang).toBe("en");
    const team = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Team vs Team",
    )!;
    await act(async () => team.click());
    const login = new URL(document.querySelector<HTMLAnchorElement>('a[href^="/login?"]')!.href);
    const next = authReturnPath(login.searchParams.get("next"));
    expect(next).toBe("/compare?entityType=team&language=en");
    await openLink(Object.fromEntries(new URL(next, location.origin).searchParams));
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search Team A"]')!;
    expect(input.placeholder).toContain("Search teams");
    api.list.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      data: [{ ...teamProfile(21).team, entityType: "team", founded: 1912 }],
      hasMore: false,
      page: 1,
      source: "saved",
      message: "กำลังแสดงข้อมูลที่บันทึกไว้",
    });
    await act(async () => input.focus());
    await act(async () => vi.advanceTimersByTimeAsync(310));
    expect(document.body.textContent).toContain("Could not load football data");
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Retry options A"]')!.click(),
    );
    await act(async () => vi.advanceTimersByTimeAsync(310));
    expect(document.body.textContent).toContain("Founded 1912");
    expect(document.body.textContent).toContain("Showing saved results");
    expect(api.request).not.toHaveBeenCalled();
  });
  it("explains a missing profile, quota and service failures in English without automatic resubmission", async () => {
    api.profile
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(async (id: number) => teamProfile(id));
    await openLink({ entityType: "team", leftId: "19", rightId: "22", language: "en" });
    expect(document.body.textContent).toContain("Could not load profile");
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Retry profile A"]')!.click(),
    );
    expect(document.body.textContent).toContain("No recent matches");
    api.request
      .mockRejectedValueOnce(new ApiRequestError("offline", 503))
      .mockRejectedValueOnce(new ApiRequestError("quota", 429));
    await submit();
    expect(document.body.textContent).toContain("AI is temporarily unavailable");
    await submit();
    expect(document.body.textContent).toContain("daily AI limit");
    expect(document.querySelector("main")?.textContent?.replace("ไทย", "")).not.toMatch(/[ก-๙]/);
    expect(api.request).toHaveBeenCalledTimes(2);
  });
  it("opens both match profiles before login and keeps their language through email sign-in", async () => {
    api.auth.mockImplementationOnce((listener) => {
      listener("INITIAL_SESSION", null);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    api.profile.mockImplementation(async (id: number) => teamProfile(id));
    await openLink({ entityType: "team", leftId: "19", rightId: "22", language: "en" });
    expect(document.body.textContent).toContain("Sign in to use AI Compare");
    expect(document.body.textContent).toContain("Sign in to compare Club 19 and Club 22");
    expect(api.profile).toHaveBeenCalledTimes(2);
    expect(api.list).not.toHaveBeenCalled();
    expect(document.querySelector('a[href="/team/19?language=en"]')?.textContent).toContain(
      "Club 19",
    );
    expect(document.querySelector('a[href="/team/22?language=en"]')?.textContent).toContain(
      "Club 22",
    );
    const login = new URL(document.querySelector<HTMLAnchorElement>('a[href^="/login?"]')!.href);
    const next = authReturnPath(login.searchParams.get("next"));
    expect(next).toBe("/compare?entityType=team&leftId=19&rightId=22&language=en");
    act(() => root.unmount());
    root = createRoot(document.getElementById("root")!);
    sessionStorage.setItem(
      "goal.last-comparison",
      JSON.stringify({ owner: "fan-a", comparisonId, language: "th" }),
    );
    await openLink(Object.fromEntries(new URL(next, location.origin).searchParams));
    expect(api.read).not.toHaveBeenCalled();
    expect(api.request).not.toHaveBeenCalled();
    api.read.mockResolvedValue({
      ...done,
      entityType: "team",
      leftId: 19,
      rightId: 22,
      language: "en",
    });
    await submit();
    expect(api.request.mock.calls[0]?.[0]).toEqual({
      entityType: "team",
      leftId: 19,
      rightId: 22,
      language: "en",
    });
    expect(document.body.textContent).toContain("Private verdict");
    expect(document.body.textContent).toContain("AI requests remaining at submission");
    expect(document.body.textContent?.replace("ไทย", "")).not.toMatch(/[ก-๙]/);
  });
  it("does not report an empty history when only upcoming games loaded, and retries one side", async () => {
    const fixture = {
      id: 71,
      startsAt: "2026-05-08T18:00:00Z",
      name: "A vs B",
      state: { code: "NS" },
      homeScore: null,
      awayScore: null,
    };
    api.profile
      .mockResolvedValueOnce({ ...teamProfile(19), fixtures: [fixture], fixturesIncomplete: true })
      .mockResolvedValueOnce({
        ...teamProfile(22),
        fixtures: [{ ...fixture, id: 72, state: { code: "FT" }, homeScore: 0, awayScore: 2 }],
      })
      .mockResolvedValueOnce(teamProfile(19));
    await openLink({ entityType: "team", leftId: "19", rightId: "22" });
    expect(document.body.textContent).toContain("โหลดข้อมูลการแข่งขันได้ไม่ครบ");
    expect(document.body.textContent).not.toContain("ยังไม่มีการแข่งขันล่าสุด");
    expect(document.querySelector('a[href="/match/71"]')).toBeNull();
    expect(document.querySelector('a[href="/match/72"]')?.textContent).toContain("0–2");
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="ลองโหลดโปรไฟล์ A อีกครั้ง"]')!
        .click(),
    );
    expect(api.profile.mock.calls.map(([id]) => id)).toEqual([19, 22, 19]);
    expect(document.body.textContent).not.toContain("โหลดข้อมูลการแข่งขันได้ไม่ครบ");
    expect(document.body.textContent).toContain("ยังไม่มีการแข่งขันล่าสุด");
    expect(api.request).not.toHaveBeenCalled();
  });
  it("keeps verified player history on failed retries and displays only reported stats in Bangkok time", async () => {
    const profile = {
      player: players[0],
      recentFixtures: [
        {
          fixtureId: 75,
          fixtureName: "A vs B",
          startsAt: "2026-05-08T18:00:00Z",
          participation: "substitute",
          minutes: 18,
          goals: 0,
          assists: null,
          jerseyNumber: null,
        },
      ],
    };
    api.profile
      .mockResolvedValueOnce({ ...profile, fixturesIncomplete: true })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(profile);
    await openLink({ entityType: "player", leftId: "1" });
    for (let i = 0; i < 2; i++) {
      const match = document.querySelector('a[href="/match/75"]');
      expect(match?.querySelector("time")?.textContent).toContain("9 พ.ค.");
      expect(match?.textContent).toContain("ลงสำรอง · 18 นาที · 0 ประตู");
      expect(match?.textContent).not.toContain("แอสซิสต์");
      expect(match?.textContent).not.toContain("#");
      expect(document.body.textContent).toContain("โหลดข้อมูลการแข่งขันได้ไม่ครบ");
      await act(async () =>
        document
          .querySelector<HTMLButtonElement>('[aria-label="ลองโหลดโปรไฟล์ A อีกครั้ง"]')!
          .click(),
      );
    }
    expect(document.body.textContent).not.toContain("โหลดข้อมูลการแข่งขันได้ไม่ครบ");
    expect(document.querySelector('a[href="/match/75"]')).not.toBeNull();
    expect(api.request).not.toHaveBeenCalled();
  });
  it("rejects mismatched IDs and retries only the failed side without using AI", async () => {
    api.profile
      .mockResolvedValueOnce(teamProfile(99))
      .mockResolvedValueOnce(teamProfile(22))
      .mockResolvedValueOnce(teamProfile(19));
    await openLink({ entityType: "team", leftId: "19", rightId: "22" });
    expect(document.body.textContent).not.toContain("Club 99");
    expect(document.body.textContent).toContain("Club 22");
    expect(document.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(true);
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="ลองโหลดโปรไฟล์ A อีกครั้ง"]')!
        .click(),
    );
    expect(document.body.textContent).toContain("Club 19");
    expect(api.profile.mock.calls.map(([id]) => id)).toEqual([19, 22, 19]);
    expect(api.request).not.toHaveBeenCalled();
  });
  it("honors a single linked player instead of restoring a stale login draft", async () => {
    sessionStorage.setItem(
      "goal.pending-comparison",
      JSON.stringify({ left: players[0], right: players[1], savedAt: Date.now() }),
    );
    await openLink({ entityType: "player", leftId: "2", rightId: "2" });
    expect(document.querySelector('a[href="/player/2"]')?.textContent).toContain("Second Player");
    expect(document.body.textContent).not.toContain("First Player");
    expect(api.profile).toHaveBeenCalledTimes(1);
    expect(api.request).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("goal.pending-comparison")).toBeNull();
  });
  it("does not let a late retry overwrite a new search or restore the wrong type", async () => {
    api.profile.mockRejectedValueOnce(new Error("offline"));
    await openLink({ entityType: "team", leftId: "19" });
    let complete!: (data: ReturnType<typeof teamProfile>) => void;
    api.profile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="ลองโหลดโปรไฟล์ A อีกครั้ง"]')!
        .click(),
    );
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Another",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => complete(teamProfile(19)));
    expect(input.value).toBe("Another");
    expect(document.body.textContent).not.toContain("Club 19");
    expect(api.request).not.toHaveBeenCalled();
  });
  it.each(["01", "0", "1e2", "-1", "9007199254740992", ["1", "2"]])(
    "never fetches malformed profile IDs (%j)",
    async (leftId) => {
      await openLink({ entityType: "player", leftId });
      expect(api.profile).not.toHaveBeenCalled();
      expect(api.request).not.toHaveBeenCalled();
    },
  );

  it("requests English analysis and reloads it without spending quota twice", async () => {
    await mount();
    api.read.mockResolvedValue({ ...done, language: "en" });
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="English analysis"]')!.click(),
    );
    expect(api.request).not.toHaveBeenCalled();
    await submit();
    expect(api.request.mock.calls[0]?.[0]).toMatchObject({ language: "en" });
    expect(document.body.textContent).toContain("Private verdict");
    act(() => root.unmount());
    root = createRoot(document.getElementById("root")!);
    await mount(false);
    expect(api.read).toHaveBeenCalledTimes(2);
    expect(api.request).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("Private verdict");
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Thai analysis"]')!.click(),
    );
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(document.body.textContent).toContain("Second Player");
    expect(api.request).toHaveBeenCalledOnce();
  });

  it("keeps the login draft language and rejects results in a different language", async () => {
    sessionStorage.setItem(
      "goal.pending-comparison",
      JSON.stringify({
        left: players[0],
        right: players[1],
        language: "en",
        savedAt: Date.now(),
      }),
    );
    await mount(false);
    expect(api.request).not.toHaveBeenCalled();
    await submit();
    expect(api.request.mock.calls[0]?.[0]).toMatchObject({ language: "en" });
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });
  it("releases a comparison POST after 30 seconds without automatically posting again", async () => {
    await mount();
    let accept!: (value: unknown) => void;
    api.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );
    await submit();
    const button = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => vi.advanceTimersByTimeAsync(29_999));
    expect(button.disabled).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(button.disabled).toBe(false);
    expect(api.request.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(document.body.textContent).toContain("ยังยืนยันไม่ได้ว่าระบบได้รับคำขอ");
    await act(async () => accept({ comparisonId, quotaRemaining: 99 }));
    expect(api.read).not.toHaveBeenCalled();
    expect(api.request).toHaveBeenCalledOnce();
    await submit();
    expect(document.body.textContent).toContain("Private verdict");
  });

  it.each(["Team vs Team", "English"])(
    "aborts an in-flight POST when switching to %s and ignores late results",
    async (label) => {
      await mount();
      let accept!: (value: unknown) => void;
      api.request.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            accept = resolve;
          }),
      );
      await submit();
      const toggle = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === label,
      );
      await act(async () => toggle!.click());
      expect(api.request.mock.calls[0]![1].signal.aborted).toBe(true);
      await act(async () => accept({ comparisonId, quotaRemaining: 99 }));
      expect(api.read).not.toHaveBeenCalled();
      expect(JSON.stringify(sessionStorage)).not.toContain(comparisonId);
      expect(document.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it("rechecks a timed-out reservation by ID without creating another request", async () => {
    await mount();
    api.read.mockImplementationOnce(() => new Promise(() => {}));
    await submit();
    expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 2 ครั้ง ณ เวลาส่งคำขอ");
    await act(async () => vi.advanceTimersByTimeAsync(180_000));
    expect(api.read.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
    expect(document.body.textContent).toContain("ตรวจสอบผลอีกครั้ง");
    await submit();
    expect(api.request).toHaveBeenCalledOnce();
    expect(api.read.mock.lastCall?.[0]).toBe(comparisonId);
    expect(document.body.textContent).toContain("Private verdict");
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  });

  it("drops the submission balance when editing either side of a completed pair", async () => {
    await mount();
    await submit();
    expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 2 ครั้ง ณ เวลาส่งคำขอ");
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "New");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  });

  it("discards a prior submission balance if the next POST or generation fails", async () => {
    await mount();
    await submit();
    expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 2 ครั้ง ณ เวลาส่งคำขอ");
    api.request.mockRejectedValueOnce(new ApiRequestError("offline", 503));
    await submit();
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
    api.read.mockResolvedValueOnce({
      ...done,
      status: "failed",
      failureReason: "generation_failed",
      result: null,
    });
    await submit();
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  });

  it("distinguishes an unavailable service from personal quota and lets a later request succeed", async () => {
    await mount();
    api.read.mockResolvedValueOnce({
      ...done,
      result: null,
      status: "failed",
      failureReason: "service_unavailable",
    });
    await submit();
    expect(document.body.textContent).toContain("บริการ AI ไม่พร้อมใช้งานชั่วคราว");
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
    await submit();
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain("Private verdict");
    expect(document.body.textContent).not.toContain("ไม่พร้อมใช้งาน");
    api.request.mockRejectedValueOnce(new ApiRequestError("private error", 429));
    await submit();
    expect(document.body.textContent).toContain("ใช้สิทธิ์ AI ครบสำหรับวันนี้แล้ว");
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  });

  it("restores the owner's last job on reload without storing content and clears it on account change", async () => {
    await mount();
    await submit();
    expect(JSON.stringify(sessionStorage)).toContain(comparisonId);
    expect(JSON.stringify(sessionStorage)).not.toContain("Private verdict");
    expect(JSON.stringify(sessionStorage)).not.toContain("First Player");
    act(() => root.unmount());
    root = createRoot(document.getElementById("root")!);
    await mount(false);
    expect(api.read).toHaveBeenCalledTimes(2);
    expect(api.request).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("Private verdict");
    expect(document.body.textContent).toContain("Second Player");
    await act(async () => session("SIGNED_IN", { user: { id: "fan-b" } }));
    expect(JSON.stringify(sessionStorage)).not.toContain(comparisonId);
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(document.body.textContent).not.toContain("Second Player");
  });

  it("rejects a result for a different comparison pair", async () => {
    await mount();
    api.read.mockResolvedValueOnce({ ...done, leftId: 99 });
    await submit();
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("labels a prior result for the same pair while refreshing, but clears it if access expires", async () => {
    await mount();
    await submit();
    api.read
      .mockResolvedValueOnce({ status: "running" })
      .mockRejectedValueOnce(new ApiRequestError("expired", 401));
    await submit();
    expect(document.body.textContent).toContain("Private verdict");
    expect(document.body.textContent).toContain("ผลเปรียบเทียบก่อนหน้า");
    expect(document.querySelector("time")?.dateTime).toBe(done.updatedAt);
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(JSON.stringify(sessionStorage)).not.toContain(comparisonId);
  });

  it("selects distinct players, polls the reservation and hides the verdict on account change", async () => {
    await mount(false);
    for (const input of document.querySelectorAll<HTMLInputElement>('input[role="combobox"]')) {
      await act(async () => input.focus());
      const choices = document.querySelectorAll<HTMLElement>("[cmdk-item]");
      expect(choices.length).toBe(input === document.querySelector("input") ? 2 : 1);
      await act(async () => choices[0]!.click());
    }
    api.read.mockResolvedValueOnce({ status: "running" });
    await submit();
    expect(api.request.mock.calls[0]?.[0]).toMatchObject({
      entityType: "player",
      leftId: 1,
      rightId: 2,
    });
    expect(document.body.textContent).toContain("AI กำลังเปรียบเทียบ");
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(document.body.textContent).toContain("Private verdict");
    expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 2 ครั้ง ณ เวลาส่งคำขอ");
    await act(async () => session("SIGNED_IN", { user: { id: "fan-b" } }));
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  });

  it.each([401, 403, 404])("stops polling on a permanent %i error", async (status) => {
    await mount();
    api.read.mockRejectedValue(new ApiRequestError("private details", status));
    await submit();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("AI กำลังเปรียบเทียบ");
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("private details");
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
    if (status === 401)
      expect(document.querySelector('a[href^="/login?next="]')?.getAttribute("href")).toBe(
        "/login?next=" + encodeURIComponent("/compare?entityType=player&leftId=1&rightId=2"),
      );
  });

  it("searches for two teams and displays the result after a temporary read failure", async () => {
    await mount(false);
    const team = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Team vs Team",
    );
    await act(async () => team!.click());
    api.profile.mockResolvedValue({ fixtures: [] });
    const inputs = document.querySelectorAll<HTMLInputElement>('input[role="combobox"]');
    for (const [index, name] of ["Blue FC", "Green FC"].entries()) {
      api.list.mockResolvedValueOnce({
        data: [
          {
            entityType: "team",
            id: index + 10,
            name,
            shortCode: null,
            founded: null,
            imageUrl: null,
          },
        ],
        page: 1,
        hasMore: false,
      });
      await act(async () => {
        const input = inputs[index]!;
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          name,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => vi.advanceTimersByTimeAsync(310));
      expect(api.list.mock.lastCall?.[0]).toMatchObject({ q: name, entityType: "team" });
      await act(async () => document.querySelector<HTMLElement>("[cmdk-item]")!.click());
    }
    api.read
      .mockRejectedValueOnce(new ApiRequestError("temporarily offline", 503))
      .mockResolvedValueOnce({ ...done, leftId: 10, rightId: 11, entityType: "team" });
    await submit();
    expect(api.request.mock.lastCall?.[0]).toMatchObject({
      entityType: "team",
      leftId: 10,
      rightId: 11,
    });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(document.body.textContent).toContain("Private verdict");
    expect(api.read).toHaveBeenCalledTimes(2);
  });

  it("shows sign-in instead of repeatedly submitting as an expired session", async () => {
    await mount();
    api.request.mockRejectedValueOnce(new ApiRequestError("expired", 401));
    await submit();
    expect(api.read).not.toHaveBeenCalled();
    expect(document.querySelector('a[href^="/login?next="]')?.getAttribute("href")).toBe(
      "/login?next=" + encodeURIComponent("/compare?entityType=player&leftId=1&rightId=2"),
    );
  });

  it("discards the pending player comparison when switching to teams", async () => {
    await mount();
    api.read.mockResolvedValueOnce({ status: "running" });
    await submit();
    expect(document.body.textContent).toContain("สิทธิ์ AI คงเหลือ 2 ครั้ง ณ เวลาส่งคำขอ");
    const team = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Team vs Team",
    );
    await act(async () => team!.click());
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("Private verdict");
    expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  });

  it("starts a fresh search when a selection is restored after login", async () => {
    await mount();
    await act(async () => document.querySelector<HTMLInputElement>("input")!.focus());
    await act(async () => vi.advanceTimersByTimeAsync(310));
    expect(api.list.mock.lastCall?.[0]).toMatchObject({ page: 1, q: "First Player" });
    expect(api.list.mock.lastCall?.[0].source).toBeUndefined();
  });

  it("keeps the Thai query when matching a player with an English name", async () => {
    await mount(false);
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const type = async (q: string) => {
      await act(async () => {
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, q);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => vi.advanceTimersByTimeAsync(310));
    };
    api.list.mockResolvedValueOnce({ data: [], hasMore: false, page: 1, source: "saved" });
    await type("ไม่เจอคนนี้");
    expect(document.body.textContent).toContain("ลองใช้ชื่อภาษาอังกฤษ");
    api.list.mockResolvedValueOnce({
      data: [{ ...players[0], displayName: "L. Messi" }],
      hasMore: false,
      page: 1,
      source: "saved",
    });
    await type("เมสซี่");
    expect(api.list.mock.lastCall?.[0].q).toBe("เมสซี่");
    expect(document.querySelector("[cmdk-item]")?.textContent).toContain("L. Messi");
  });

  it("retries a failed options page without losing existing choices or switching queries", async () => {
    await act(async () =>
      root.render(
        <AiComparePanel
          initialItems={players}
          initialHasMore
          initialSource="saved"
          initialMessage="ตัวเลือกจากเซิร์ฟเวอร์"
        />,
      ),
    );
    api.list.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      data: [{ ...players[0], id: 3, displayName: "Third option" }],
      page: 2,
      hasMore: false,
    });
    await act(async () => document.querySelector<HTMLInputElement>("input")!.focus());
    expect(document.body.textContent).toContain("ตัวเลือกจากเซิร์ฟเวอร์");
    expect(document.body.textContent).not.toContain("ข้อมูลที่บันทึกไว้");
    await act(async () => {
      document.querySelector("[cmdk-list]")!.dispatchEvent(new Event("scroll"));
    });
    expect(api.list.mock.calls[0]?.[0]).toMatchObject({ page: 2, source: "saved" });
    expect(document.querySelectorAll("[cmdk-item]")).toHaveLength(2);
    const retry = document.querySelector<HTMLButtonElement>(
      'button[aria-label="ลองโหลดตัวเลือก A อีกครั้ง"]',
    );
    expect(retry).not.toBeNull();
    await act(async () => retry!.click());
    expect(api.list.mock.calls[1]?.[0]).toMatchObject({ page: 2, source: "saved" });
    expect(document.body.textContent).toContain("Third option");
  });

  it.each(["saved", "provider"])(
    "keeps the %s catalog for paging and retry until the search changes",
    async (source) => {
      await mount(false);
      const search = async (name: string) => {
        const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
        await act(async () => {
          input.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
            input,
            name,
          );
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => vi.advanceTimersByTimeAsync(310));
      };
      api.list.mockResolvedValueOnce({ data: players, hasMore: true, page: 1, source });
      await search("Player");
      expect(api.list.mock.lastCall?.[0].source).toBeUndefined();
      expect(document.querySelectorAll("[cmdk-item]")).toHaveLength(2);
      expect(document.body.textContent?.includes("ข้อมูลที่บันทึกไว้")).toBe(source === "saved");
      api.list.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
        data: [],
        hasMore: false,
        page: 2,
        source,
        message: "คำแนะนำจากระบบ",
      });
      await act(async () =>
        document.querySelector("[cmdk-list]")!.dispatchEvent(new Event("scroll")),
      );
      expect(api.list.mock.lastCall?.[0]).toMatchObject({ q: "Player", page: 2, source });
      await act(async () =>
        document
          .querySelector<HTMLButtonElement>('button[aria-label="ลองโหลดตัวเลือก A อีกครั้ง"]')!
          .click(),
      );
      expect(api.list.mock.lastCall?.[0]).toMatchObject({ q: "Player", page: 2, source });
      expect(document.body.textContent).toContain("คำแนะนำจากระบบ");
      await search("First");
      expect(api.list.mock.lastCall?.[0]).toMatchObject({ q: "First", page: 1 });
      expect(api.list.mock.lastCall?.[0].source).toBeUndefined();
      expect(document.body.textContent).not.toContain("คำแนะนำจากระบบ");
    },
  );

  it("distinguishes a failed profile read from an empty history and retries only that player", async () => {
    api.profile.mockRejectedValueOnce(new Error("profile unavailable"));
    await mount();
    const retry = document.querySelector<HTMLButtonElement>(
      'button[aria-label="ลองโหลดโปรไฟล์ A อีกครั้ง"]',
    );
    expect(retry).not.toBeNull();
    await act(async () => retry!.click());
    expect(api.profile.mock.calls.map(([id]) => id)).toEqual([1, 2, 1]);
    expect(document.body.textContent).not.toContain("โหลดโปรไฟล์ไม่สำเร็จ");
  });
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

it("pins private POST and GET to the same account, dropping the verdict on focus after a switch", async () => {
  await mount();
  await submit();
  expect(document.body.textContent).toContain("Private verdict");
  expect(api.request.mock.calls[0]?.[1].headers.authorization).toBe("Bearer first");
  expect(api.read.mock.calls[0]?.[1].headers.authorization).toBe("Bearer first");
  api.getSession.mockResolvedValueOnce({
    data: { session: { user: { id: "fan-b" }, access_token: "next" } },
  });
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(document.body.textContent).not.toContain("Private verdict");
  expect(JSON.stringify(sessionStorage)).not.toContain(comparisonId);
});

it("does not fetch a private result if the session changed after reservation", async () => {
  await mount();
  api.getSession
    .mockResolvedValueOnce({ data: { session: { user: { id: "fan-a" }, access_token: "first" } } })
    .mockResolvedValue({ data: { session: { user: { id: "fan-b" }, access_token: "next" } } });
  await submit();
  expect(api.request).toHaveBeenCalledTimes(1);
  expect(api.read).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("สิทธิ์ AI คงเหลือ");
  expect(JSON.stringify(sessionStorage)).not.toContain(comparisonId);
  expect(document.querySelector('a[href^="/login?next="]')).not.toBeNull();
});

it("keeps matching names distinguishable in the comparison picker", async () => {
  const items = ["Fulham", "Antigua GFC"].map((recentSquad, index) => ({
    ...players[index]!,
    displayName: "A. Robinson",
    recentSquad,
  }));
  api.list.mockResolvedValue({ data: items, hasMore: false, page: 1 });
  await act(async () => root.render(<AiComparePanel initialItems={items} initialSource="saved" />));
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[role="combobox"]')!.focus(),
  );
  await act(async () => vi.advanceTimersByTimeAsync(310));
  const options = [...document.querySelectorAll('[role="option"]')].map(
    (option) => option.textContent,
  );
  expect(options).toEqual([
    expect.stringContaining("มีชื่อล่าสุดกับ Fulham"),
    expect.stringContaining("มีชื่อล่าสุดกับ Antigua GFC"),
  ]);
});
