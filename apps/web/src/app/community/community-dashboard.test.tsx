// @vitest-environment jsdom
import type { NotificationPreferences } from "@goal-app/api-client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import CommunityPage from "./page";
import { CommunityDashboard } from "./community-dashboard";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));

const api = vi.hoisted(() => ({
  session: vi.fn(),
  user: vi.fn<() => string | null>(() => "fan"),
  read: vi.fn(),
  save: vi.fn(),
  feed: vi.fn(),
  history: vi.fn(),
  markRead: vi.fn(),
  favorites: vi.fn(),
  remove: vi.fn(),
  unfollow: vi.fn(),
  listFollows: vi.fn(),
  follow: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({ auth: { getSession: api.session } }),
}));
const ownerRequest = { headers: { authorization: "Bearer fan-token" } };
vi.mock("@/components/community/use-community-user", () => ({ useCommunityUser: api.user }));
vi.mock("@goal-app/api-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getNotificationPreferences: api.read,
  updateNotificationPreferences: api.save,
  getPersonalizedFootballFeed: api.feed,
  listMyFavorites: api.favorites,
  removeMyFavorite: api.remove,
  unfollowMatch: api.unfollow,
  listMyMatchFollows: api.listFollows,
  followMatch: api.follow,
  listMyNotifications: api.history,
  markMyNotificationRead: api.markRead,
}));

const saved: NotificationPreferences = {
  aiContext: true,
  allowLiveDuringQuietHours: false,
  goal: true,
  halftimeFulltime: true,
  kickoffReminder: true,
  lineup: true,
  newsBreaking: false,
  quietHoursEnabled: true,
  quietHoursEnd: "07:30",
  quietHoursStart: "22:30",
  redCard: true,
  substitution: false,
  timezone: "Asia/Bangkok",
  trendingNews: false,
  yellowCard: false,
};
let root: Root;
beforeEach(() => {
  api.session
    .mockReset()
    .mockResolvedValue({ data: { session: { user: { id: "fan" }, access_token: "fan-token" } } });
  api.user.mockReset().mockReturnValue("fan");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.feed.mockReset().mockResolvedValue({ data: [] });
  api.history.mockReset().mockResolvedValue({ data: [], nextCursor: null });
  api.markRead.mockReset();
  api.listFollows.mockReset().mockResolvedValue({ data: [] });
  api.favorites.mockReset().mockResolvedValue({ data: [] });
  api.remove.mockReset();
  api.unfollow.mockReset();
  api.follow.mockReset();
  api.read.mockReset().mockResolvedValue(saved);
  api.save.mockReset().mockImplementation(async (patch) => ({ ...saved, ...patch }));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function button(name: string) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent === name)!;
}

it.each(["notification-history", "followed-matches", "unexpected"])(
  "keeps only supported Community sections through guest sign-in (%s)",
  async (section) => {
    const previous = window.location.href;
    try {
      api.user.mockReturnValue(null);
      window.history.replaceState(null, "", "#" + section);
      await act(async () => root.render(<CommunityDashboard />));
      const link = document.querySelector<HTMLAnchorElement>('a[href^="/login?"]')!;
      expect(new URL(link.href).searchParams.get("next")).toBe(
        section === "unexpected" ? "/community" : "/community#" + section,
      );
      expect(api.history).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", previous);
    }
  },
);

it("focuses the followed list once the requested section has loaded", async () => {
  const previous = window.location.href;
  try {
    window.history.replaceState(null, "", "#followed-matches");
    await act(async () => root.render(<CommunityDashboard />));
    expect(document.activeElement?.id).toBe("followed-matches");
  } finally {
    window.history.replaceState(null, "", previous);
  }
});

it("refuses to start any Community read for another session and allows a retry", async () => {
  api.session.mockResolvedValue({
    data: { session: { user: { id: "other" }, access_token: "other-token" } },
  });
  await act(async () => root.render(<CommunityDashboard />));
  for (const endpoint of [api.favorites, api.listFollows, api.feed, api.history, api.read])
    expect(endpoint).not.toHaveBeenCalled();
  api.session.mockResolvedValue({
    data: { session: { user: { id: "fan" }, access_token: "renewed" } },
  });
  await act(async () => button("ลองใหม่").click());
  for (const endpoint of [api.favorites, api.listFollows, api.feed, api.history, api.read])
    expect(endpoint.mock.lastCall?.at(-1)).toMatchObject({
      headers: { authorization: "Bearer renewed" },
      signal: expect.anything(),
    });
});
it("stops score and inbox reads after a session switch, then uses a fresh token on return", async () => {
  vi.useFakeTimers();
  api.favorites.mockResolvedValue({ data: [{ entityType: "team", entityId: 7, name: "Town" }] });
  await act(async () => root.render(<CommunityDashboard />));
  api.session.mockResolvedValue({
    data: { session: { user: { id: "other" }, access_token: "other-token" } },
  });
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  for (const endpoint of [api.feed, api.history, api.listFollows])
    expect(endpoint).toHaveBeenCalledTimes(1);
  api.session.mockResolvedValue({
    data: { session: { user: { id: "fan" }, access_token: "renewed" } },
  });
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  for (const endpoint of [api.feed, api.history, api.listFollows])
    expect(endpoint.mock.lastCall?.at(-1)).toMatchObject({
      headers: { authorization: "Bearer renewed" },
    });
});

it("updates scores without touching preferences and cancels reads before an unfollow", async () => {
  vi.useFakeTimers();
  const fixture = {
    id: 42,
    name: "Town vs United",
    league: { name: "League" },
    participants: [],
    state: { code: "2H" },
    isLive: true,
    homeScore: 1,
    awayScore: 0,
    startsAt: "2026-12-31T11:00:00Z",
  };
  const final = { ...fixture, isLive: false, state: { code: "FT" }, awayScore: 1 };
  api.feed
    .mockResolvedValueOnce({ data: [{ fixture, reasons: ["followed_match"] }] })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: [{ fixture: final, reasons: ["followed_match"] }] });
  api.listFollows
    .mockResolvedValueOnce({ data: [{ fixtureId: 42, fixture }] })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: [{ fixtureId: 42, fixture: final }] });
  await act(async () => root.render(<CommunityDashboard />));
  expect(document.body.textContent).toContain("LIVE · ครึ่งหลัง");
  const scores = () =>
    Array.from(document.querySelectorAll('a[href="/match/42"] span.font-headline'));
  expect(scores()).toHaveLength(2);
  for (const score of scores()) expect(score.classList.contains("text-primary")).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(document.body.textContent).not.toContain("LIVE · ครึ่งหลัง");
  expect(document.body.textContent?.match(/สกอร์ที่บันทึกไว้/g)).toHaveLength(2);
  expect(scores()).toHaveLength(2);
  for (const score of scores())
    expect(score.classList.contains("text-muted-foreground")).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(document.body.textContent?.match(/1 : 1/g)).toHaveLength(2);
  for (const score of scores()) expect(score.classList.contains("text-foreground")).toBe(true);
  expect(api.read).toHaveBeenCalledTimes(1);
  api.listFollows.mockRejectedValueOnce(new Error("offline"));
  api.feed.mockRejectedValueOnce(new Error("offline"));
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(document.body.textContent).toContain("อัปเดตสกอร์ไม่ได้");
  expect(document.body.textContent?.match(/1 : 1/g)).toHaveLength(2);
  for (const score of scores()) expect(score.classList.contains("text-foreground")).toBe(true);
  let finish!: (data: unknown) => void;
  api.listFollows.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  const request = api.listFollows.mock.lastCall?.[0].signal;
  await act(async () => button("Unfollow").click());
  expect(request.aborted).toBe(true);
  await act(async () => finish({ data: [{ fixtureId: 42, fixture }] }));
  expect(document.body.textContent).not.toContain("Town vs United");
});

it("shows an unread item on a later page and clears the badge only after a confirmed read", async () => {
  const readAt = "2026-12-31T09:00:00Z";
  const row = { id: "a", title: "ข่าวใหม่", status: "sent", createdAt: readAt, readAt };
  api.history
    .mockResolvedValueOnce({ data: [row], nextCursor: "next", unreadCount: 1 })
    .mockResolvedValueOnce({
      data: [{ ...row, id: "b", title: "ข่าวก่อนหน้า", readAt: null }],
      nextCursor: null,
    });
  api.markRead
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ id: "b", readAt });
  await act(async () => root.render(<CommunityDashboard />));
  const inbox = document.querySelector('a[href="#notification-history"]')!;
  expect(inbox.textContent).toContain("ยังไม่ได้อ่าน 1");
  await act(async () => button("โหลดการแจ้งเตือนเพิ่มเติม").click());
  await act(async () => button("ทำเครื่องหมายว่าอ่านแล้ว").click());
  expect(inbox.textContent).toContain("ยังไม่ได้อ่าน 1");
  await act(async () => button("ทำเครื่องหมายว่าอ่านแล้ว").click());
  expect(inbox.textContent).not.toContain("ยังไม่ได้อ่าน");
});

it("clears withdrawn items, unread state and stale pagination on a confirmed empty refresh", async () => {
  vi.useFakeTimers();
  api.history.mockResolvedValueOnce({
    data: [
      {
        id: "gone",
        title: "ข่าวที่ถูกถอน",
        status: "suppressed",
        createdAt: "2026-12-31T12:00:00Z",
        readAt: null,
      },
    ],
    nextCursor: "old",
  });
  await act(async () => root.render(<CommunityDashboard />));
  const inbox = document.querySelector('a[href="#notification-history"]')!;
  expect(inbox.textContent).toContain("ยังไม่ได้อ่าน");
  expect(document.body.textContent).toContain("ข่าวที่ถูกถอน");
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(inbox.textContent).not.toContain("ยังไม่ได้อ่าน");
  expect(document.body.textContent).not.toContain("ข่าวที่ถูกถอน");
  expect(document.body.textContent).not.toContain("โหลดการแจ้งเตือนเพิ่มเติม");
  expect(document.body.textContent).toContain("ยังไม่มีการแจ้งเตือน");
});

it("refreshes only the inbox, keeping loaded pages and confirmed reads", async () => {
  vi.useFakeTimers();
  const first = {
    id: "a",
    title: "ประตูแรก",
    status: "suppressed",
    createdAt: "2026-12-31T09:00:00Z",
    readAt: null,
  };
  const older = { ...first, id: "b", title: "เริ่มแข่ง", createdAt: "2026-12-31T08:00:00Z" };
  const next = { ...first, id: "c", title: "ประตูที่สอง", createdAt: "2026-12-31T10:00:00Z" };
  api.history
    .mockResolvedValueOnce({ data: [first], nextCursor: "A" })
    .mockResolvedValueOnce({ data: [older], nextCursor: "B" })
    .mockResolvedValueOnce({ data: [next, first], nextCursor: "A" })
    .mockResolvedValueOnce({ data: [older], nextCursor: null });
  api.markRead.mockResolvedValueOnce({ id: first.id, readAt: "2026-12-31T09:15:00Z" });
  await act(async () => root.render(<CommunityDashboard />));
  const inbox = document.querySelector('a[href="#notification-history"]');
  expect(document.getElementById("notification-history")?.textContent).toContain(first.title);
  expect(inbox?.textContent).toContain("ยังไม่ได้อ่าน");
  await act(async () => button("ทำเครื่องหมายว่าอ่านแล้ว").click());
  expect(inbox?.textContent).not.toContain("ยังไม่ได้อ่าน");
  await act(async () => button("โหลดการแจ้งเตือนเพิ่มเติม").click());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(document.body.textContent).toContain(next.title);
  expect(inbox?.textContent).toContain("ยังไม่ได้อ่าน");
  expect(document.body.textContent).toContain("เฉพาะในแอป");
  expect(document.body.textContent).toContain("อ่านแล้ว");
  await act(async () => button("โหลดการแจ้งเตือนเพิ่มเติม").click());
  expect(api.history.mock.lastCall?.[0].cursor).toBe("B");
  expect(api.history.mock.lastCall?.[1]).toMatchObject(ownerRequest);
  expect(document.querySelectorAll("article")).toHaveLength(3);
  expect(api.read).toHaveBeenCalledTimes(1);
  expect(api.feed).toHaveBeenCalledTimes(1);
});

it("pauses refresh while hidden, then recovers from a failed request without losing history", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const first = {
    id: "a",
    title: "ประตูแรก",
    status: "sent",
    createdAt: "2026-12-31T09:00:00Z",
    readAt: null,
  };
  api.history
    .mockResolvedValue({ data: [first], nextCursor: null })
    .mockResolvedValueOnce({ data: [first], nextCursor: null })
    .mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(api.history).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(document.body.textContent).toContain("โหลดข้อมูลต่อไปนี้ไม่สำเร็จ");
  expect(document.body.textContent).toContain(first.title);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(document.body.textContent).not.toContain("โหลดข้อมูลต่อไปนี้ไม่สำเร็จ");
});

it.each([
  [
    "ai_context",
    "en",
    "0198b135-d9d0-7000-8000-000000000007",
    "/match/42?tab=ai&language=en&analysisId=0198b135-d9d0-7000-8000-000000000007",
  ],
  ["ai_context", undefined, undefined, "/match/42?tab=ai&language=th"],
  ["ai_context", "xx", "bad-id&next=bad", "/match/42?tab=ai&language=th"],
  ["ai_context", "en", "00000000-0000-0000-0000-000000000000", "/match/42?tab=ai&language=en"],
  ["goal", "en", "0198b135-d9d0-7000-8000-000000000007", "/match/42?language=en"],
  ["goal", "th", undefined, "/match/42"],
  ["lineup", "en", undefined, "/match/42?tab=lineups&language=en"],
  ["lineup", undefined, undefined, "/match/42?tab=lineups"],
] as const)(
  "routes a %s inbox item with language %s to its own destination",
  async (category, language, analysisId, href) => {
    const id = "0198b135-d9d0-7000-8000-000000000003";
    api.history.mockResolvedValueOnce({
      data: [
        {
          id,
          category,
          language,
          analysisId,
          title: "Alert",
          status: "sent",
          createdAt: "2026-12-31T09:00:00Z",
          readAt: null,
          fixtureId: 42,
        },
      ],
      nextCursor: null,
    });
    api.markRead.mockResolvedValueOnce({ id, readAt: "2026-12-31T10:00:00Z" });
    await act(async () => root.render(<CommunityDashboard />));
    const link = document.querySelector<HTMLAnchorElement>("article a")!;
    expect(link.getAttribute("href")).toBe(href);
    link.addEventListener("click", (event) => event.preventDefault());
    await act(async () => link.click());
    expect(api.markRead).toHaveBeenCalledExactlyOnceWith(id, ownerRequest);
  },
);
it.each([
  ["trending_news", "en", "language=en&mode=trending"],
  ["breaking_news", "th", "mode=latest"],
] as const)(
  "keeps the language and feed of %s on the article link",
  async (category, language, query) => {
    const articleId = "0198b135-d9d0-7000-8000-000000000006";
    api.history.mockResolvedValueOnce({
      data: [
        {
          id: "0198b135-d9d0-7000-8000-000000000003",
          category,
          language,
          articleId,
          title: "Alert",
          status: "sent",
          createdAt: "2026-12-31T09:00:00Z",
          readAt: null,
          fixtureId: null,
        },
      ],
      nextCursor: null,
    });
    await act(async () => root.render(<CommunityDashboard />));
    expect(document.querySelector("article a")?.getAttribute("href")).toBe(
      `/news?${query}&articleId=${articleId}`,
    );
  },
);

it("marks an inbox item only after confirmation and lets a failed request be retried", async () => {
  const id = "0198b135-d9d0-7000-8000-000000000003";
  api.history.mockResolvedValueOnce({
    data: [
      {
        id,
        title: "จบเกม",
        status: "sent",
        createdAt: "2026-12-31T09:00:00Z",
        readAt: null,
        fixtureId: 42,
      },
    ],
    nextCursor: null,
  });
  api.markRead
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ id, readAt: "2026-12-31T10:00:00Z" });
  await act(async () => root.render(<CommunityDashboard />));
  expect(api.markRead).not.toHaveBeenCalled();
  await act(async () => button("ทำเครื่องหมายว่าอ่านแล้ว").click());
  expect(document.body.textContent).toContain("บันทึกสถานะการอ่านไม่สำเร็จ");
  await act(async () => button("ทำเครื่องหมายว่าอ่านแล้ว").click());
  expect(api.markRead).toHaveBeenLastCalledWith(id, ownerRequest);
  expect(button("ทำเครื่องหมายว่าอ่านแล้ว")).toBeUndefined();
  expect(document.body.textContent).toContain("อ่านแล้ว");
});
function field(id: string) {
  return document.getElementById(`community-${id}`)!;
}
async function timezone(value: string) {
  await act(async () => {
    const input = field("timezone");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("distinguishes scheduled fixtures, saved updates and final scores across Community", async () => {
  const fixture = {
    id: 42,
    league: { name: "League" },
    name: "Home vs Away",
    participants: [],
    startsAt: "2026-12-31T17:00:00Z",
    homeScore: 0,
    awayScore: 0,
    state: { code: "FT" },
    isLive: false,
  };
  api.listFollows.mockResolvedValueOnce({
    data: [
      { fixtureId: 42, fixture, notificationsEnabled: true, liveAlertsDuringQuietHours: false },
    ],
  });
  api.feed.mockResolvedValueOnce({
    data: [
      {
        fixture: { ...fixture, id: 43, state: { code: "NS" }, homeScore: null, awayScore: null },
        reasons: ["favorite_team"],
      },
      {
        fixture: {
          ...fixture,
          id: 44,
          state: { code: null },
          scoreObservedAt: "2026-12-31T17:39:00Z",
        },
        reasons: ["favorite_team"],
      },
    ],
  });
  await act(async () => root.render(<CommunityDashboard />));
  const row = (id: number) => document.querySelector('a[href="/match/' + id + '"]')!.textContent;
  expect(row(42)).toMatch(/จบการแข่งขัน.*1 ม.ค. 2570.*00:00/);
  expect(row(42)).toContain("0 : 0");
  expect(row(43)).toMatch(/ยังไม่เริ่มแข่งขัน.*00:00/);
  expect(row(43)).not.toContain("– : –");
  expect(row(44)).toMatch(/สกอร์ที่บันทึกไว้.*00:39/);
  expect(row(44)).toContain("0 : 0");
  expect(
    document
      .querySelector('a[href="/match/42"] span.font-headline')
      ?.classList.contains("text-foreground"),
  ).toBe(true);
  expect(
    document
      .querySelector('a[href="/match/44"] span.font-headline')
      ?.classList.contains("text-muted-foreground"),
  ).toBe(true);
});

it("patches one match switch and adopts the other switch changed by a second device", async () => {
  api.listFollows.mockResolvedValueOnce({
    data: [
      {
        fixtureId: 42,
        notificationsEnabled: true,
        liveAlertsDuringQuietHours: false,
        fixture: { id: 42, league: { name: "League" }, participants: [] },
      },
    ],
  });
  api.follow.mockResolvedValueOnce({
    active: true,
    follow: { fixtureId: 42, notificationsEnabled: false, liveAlertsDuringQuietHours: true },
  });
  await act(async () => root.render(<CommunityDashboard />));
  const toggle = (label: string) =>
    [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.includes(label))!
      .querySelector("button")!;
  await act(async () => toggle("แจ้งเตือนแมตช์นี้").click());
  expect(api.follow).toHaveBeenCalledExactlyOnceWith(
    42,
    { notificationsEnabled: false },
    ownerRequest,
  );
  expect(toggle("แจ้งช่วงถ่ายทอดสด").getAttribute("aria-checked")).toBe("true");
  expect(toggle("แจ้งช่วงถ่ายทอดสด").disabled).toBe(true);
});

it("does not apply a pending preferences edit to the next account", async () => {
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  api.session.mockResolvedValueOnce({
    data: { session: { user: { id: "other" }, access_token: "other-token" } },
  });
  await act(async () => button("บันทึก").click());
  expect(api.save).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("บัญชีที่ใช้งานเปลี่ยนไป");
});
it("sends only edited values including false, trims timezone, and adopts the saved response", async () => {
  api.save.mockResolvedValueOnce({
    ...saved,
    goal: false,
    newsBreaking: true,
    timezone: "Asia/Tokyo",
  });
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  await timezone("  Asia/Tokyo  ");
  await act(async () => button("บันทึก").click());
  expect(api.save).toHaveBeenCalledExactlyOnceWith(
    { goal: false, timezone: "Asia/Tokyo" },
    ownerRequest,
  );
  expect(field("pref-newsBreaking").getAttribute("aria-checked")).toBe("true");
  expect(button("บันทึก").disabled).toBe(true);
});

it("does not save when inputs are unchanged or reverted", async () => {
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => button("บันทึก").click());
  await act(async () => field("quiet-hours").click());
  await act(async () => field("quiet-hours").click());
  await timezone("  Asia/Bangkok ");
  await act(async () => button("บันทึก").click());
  expect(api.save).not.toHaveBeenCalled();
  expect(button("บันทึก").disabled).toBe(true);
});

it("keeps edits after failed saves and partial reloads while merging fresh untouched fields", async () => {
  api.feed.mockRejectedValue(new Error("unavailable"));
  api.read
    .mockResolvedValueOnce(saved)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...saved, redCard: false, timezone: "Europe/London" });
  api.save.mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  await act(async () => button("บันทึก").click());
  expect(document.body.textContent).toContain("บันทึกการแจ้งเตือนไม่สำเร็จ");
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("false");
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("false");
  expect(field("pref-redCard").getAttribute("aria-checked")).toBe("false");
  expect((field("timezone") as HTMLInputElement).value).toBe("Europe/London");
  await act(async () => button("บันทึก").click());
  expect(api.save.mock.lastCall).toEqual([{ goal: false }, ownerRequest]);
});

it("forgets reverted and externally acknowledged edits before the next refresh", async () => {
  api.feed.mockRejectedValue(new Error("unavailable"));
  api.read
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ ...saved, goal: false, redCard: false, timezone: "Europe/London" })
    .mockResolvedValueOnce(saved);
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => field("pref-goal").click());
  await act(async () => field("pref-redCard").click());
  await act(async () => field("pref-redCard").click());
  await timezone(" Asia/Bangkok ");
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-redCard").getAttribute("aria-checked")).toBe("false");
  expect((field("timezone") as HTMLInputElement).value).toBe("Europe/London");
  expect(button("บันทึก").disabled).toBe(true);
  await act(async () => button("ลองใหม่").click());
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("true");
  expect(api.save).not.toHaveBeenCalled();
});

it("retains confirmed removals and unrelated feed reasons on partial reload failures", async () => {
  const fixture = {
    id: 23,
    league: { id: 20, name: "League" },
    participants: [
      { location: "away", team: { id: 99, name: "City" } },
      { location: "home", team: { id: 24, name: "United" } },
    ],
  };
  api.favorites
    .mockResolvedValueOnce({ data: [{ entityType: "team", entityId: 24, name: "United" }] })
    .mockRejectedValue(new Error("offline"));
  api.listFollows
    .mockResolvedValueOnce({
      data: [
        { fixtureId: 23, notificationsEnabled: true, liveAlertsDuringQuietHours: false, fixture },
      ],
    })
    .mockRejectedValue(new Error("offline"));
  api.feed
    .mockResolvedValueOnce({ data: [{ fixture, reasons: ["favorite_team", "followed_match"] }] })
    .mockRejectedValue(new Error("offline"));
  api.unfollow.mockResolvedValue({ active: false, fixtureId: 23, follow: null });
  api.remove.mockResolvedValue({ active: false, entityType: "team", entityId: 24 });
  await act(async () => root.render(<CommunityDashboard />));
  expect(document.body.textContent).not.toContain("City vs United");
  await act(async () => button("Unfollow").click());
  expect(api.unfollow).toHaveBeenCalledExactlyOnceWith(23, ownerRequest);
  expect(button("Unfollow")).toBeUndefined();
  expect(document.body.textContent).toContain("ทีมโปรด");
  expect(document.body.textContent).not.toContain("ทีมโปรด · แมตช์ที่ติดตาม");
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="เลิกติดตาม United"]')!.click(),
  );
  expect(api.remove).toHaveBeenCalledExactlyOnceWith("team", 24, ownerRequest);
  expect(document.querySelector('a[href="/team/24"]')).toBeNull();
  expect(document.querySelector('a[href="/match/23"]')).toBeNull();
  expect(button("ลองใหม่")).toBeDefined();
});

it("keeps the two Arsenal destinations distinct and lets users remove a missing profile", async () => {
  const clubs = ["Belarus", "England"].map((country, i) => ({
    entityType: "team",
    entityId: i + 1,
    name: "Arsenal",
    recentLeague: { name: "Premier League", country },
  }));
  api.favorites
    .mockResolvedValueOnce({
      data: [...clubs, { entityType: "team", entityId: 3, name: "Team #3", unavailable: true }],
    })
    .mockResolvedValue({ data: clubs });
  await act(async () => root.render(<CommunityDashboard />));
  expect(document.querySelector('a[href="/team/1"]')?.textContent).toContain("Belarus");
  expect(document.querySelector('a[href="/team/2"]')?.textContent).toContain("England");
  expect(document.querySelector('a[href="/team/3"]')).toBeNull();
  const remove = document.querySelector<HTMLButtonElement>('button[aria-label*="#3"]')!;
  expect(remove.getAttribute("aria-label")).toContain("ไม่มีโปรไฟล์");
  await act(async () => remove.click());
  expect(api.remove).toHaveBeenCalledExactlyOnceWith("team", 3, ownerRequest);
  expect(document.querySelector('a[href="/team/2"]')).not.toBeNull();
});

it("keeps the inbox and settings usable when one request stalls, and ignores the late response", async () => {
  vi.useFakeTimers();
  let late!: (v: unknown) => void;
  api.favorites.mockReturnValueOnce(
    new Promise((resolve) => {
      late = resolve;
    }),
  );
  api.history.mockResolvedValue({
    data: [
      {
        id: "one",
        title: "ประตูแรก",
        status: "suppressed",
        createdAt: "2027-01-01T00:00:00Z",
        readAt: null,
      },
    ],
    nextCursor: null,
  });
  await act(async () => root.render(<CommunityDashboard />));
  expect(document.body.textContent).toContain("ประตูแรก");
  expect(document.body.textContent).not.toContain("ยังไม่มีทีม นักเตะ");
  await act(async () => field("pref-goal").click());
  await act(async () => button("บันทึก").click());
  expect(api.save).toHaveBeenCalledWith({ goal: false }, ownerRequest);
  const signal = api.favorites.mock.lastCall?.[0].signal;
  await act(async () => vi.advanceTimersByTimeAsync(20_001));
  expect(signal.aborted).toBe(true);
  expect(document.body.textContent).toContain("โหลดข้อมูลต่อไปนี้ไม่สำเร็จ รายการโปรด");
  api.favorites.mockResolvedValueOnce({
    data: [{ entityType: "team", entityId: 7, name: "New club" }],
  });
  await act(async () => button("ลองใหม่").click());
  await act(async () => late({ data: [{ entityType: "team", entityId: 8, name: "Old club" }] }));
  expect(document.body.textContent).toContain("New club");
  expect(document.body.textContent).not.toContain("Old club");
});
it("recovers only the unavailable inbox from its own retry button", async () => {
  api.history
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: [], nextCursor: null });
  await act(async () => root.render(<CommunityDashboard />));
  const retry = document.querySelector<HTMLButtonElement>("#notification-history button")!;
  expect(retry?.textContent).toContain("ลอง");
  await act(async () => retry.click());
  expect(api.history).toHaveBeenCalledTimes(2);
  expect(api.read).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("ยังไม่มีการแจ้งเตือน");
});
it("does not let a late preferences refresh replace a confirmed edit", async () => {
  api.feed.mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<CommunityDashboard />));
  let late!: (v: unknown) => void;
  api.read.mockReturnValueOnce(
    new Promise((resolve) => {
      late = resolve;
    }),
  );
  await act(async () => button("ลองใหม่").click());
  await act(async () => field("pref-goal").click());
  await act(async () => button("บันทึก").click());
  await act(async () => late(saved));
  expect(api.save).toHaveBeenCalledOnce();
  expect(field("pref-goal").getAttribute("aria-checked")).toBe("false");
});

it("updates followed scores even when the personal feed hangs during background refresh", async () => {
  vi.useFakeTimers();
  const fixture = {
    id: 42,
    name: "Town vs United",
    league: { name: "League" },
    participants: [],
    state: { code: "FT" },
    isLive: false,
    homeScore: 2,
    awayScore: 0,
    startsAt: "2026-12-31T11:00:00Z",
  };
  api.listFollows
    .mockResolvedValueOnce({ data: [{ fixtureId: 42, fixture }] })
    .mockResolvedValue({ data: [{ fixtureId: 42, fixture: { ...fixture, homeScore: 3 } }] });
  api.feed.mockResolvedValueOnce({ data: [] }).mockReturnValueOnce(new Promise(() => {}));
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(document.body.textContent).toContain("3 : 0");
  await act(async () => vi.advanceTimersByTimeAsync(20000));
  expect(document.body.textContent).toContain("อัปเดตสกอร์ไม่ได้");
  expect(document.body.textContent).toContain("3 : 0");
  await act(async () => vi.advanceTimersByTimeAsync(40000));
  expect(document.body.textContent).not.toContain("อัปเดตสกอร์ไม่ได้");
});

it("does not restore the previous account's inbox after switching users", async () => {
  let late!: (page: unknown) => void;
  api.history
    .mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve;
      }),
    )
    .mockResolvedValueOnce({ data: [], nextCursor: null });
  await act(async () => root.render(<CommunityDashboard />));
  const signal = api.history.mock.lastCall?.[1].signal;
  expect(document.body.textContent).not.toContain("ยังไม่มีการแจ้งเตือน");
  api.user.mockReturnValue("another");
  api.session.mockResolvedValue({
    data: { session: { user: { id: "another" }, access_token: "another-token" } },
  });
  await act(async () => root.render(<CommunityDashboard />));
  expect(signal.aborted).toBe(true);
  expect(api.history.mock.lastCall?.[1]?.headers.authorization).toBe("Bearer another-token");
  await act(async () =>
    late({
      data: [
        {
          id: "old",
          title: "Private alert",
          createdAt: "2027-01-01T00:00:00Z",
          readAt: null,
          status: "suppressed",
        },
      ],
      nextCursor: null,
    }),
  );
  expect(document.body.textContent).not.toContain("Private alert");
  expect(document.body.textContent).toContain("ยังไม่มีการแจ้งเตือน");
});

it("keeps the requested inbox when changing language and signing in", async () => {
  const previous = window.location.href;
  try {
    api.user.mockReturnValue(null);
    window.history.replaceState(null, "", "/community?language=en#notification-history");
    const page = await CommunityPage();
    await act(async () => root.render(page));
    expect(document.querySelector("main")?.lang).toBe("en");
    expect(document.querySelector('a[hreflang="th"]')?.getAttribute("href")).toBe(
      "/community#notification-history",
    );
    const link = document.querySelector<HTMLAnchorElement>('a[href^="/login?"]')!;
    expect(link.textContent).toBe("Sign in");
    expect(new URL(link.href).searchParams.get("next")).toBe(
      "/community?language=en#notification-history",
    );
    expect(api.read).not.toHaveBeenCalled();
  } finally {
    window.history.replaceState(null, "", previous);
  }
});

it("renders English in all five sections, preserves article language and saves only changed preferences", async () => {
  const fixture = {
    id: 42,
    league: { name: "League" },
    name: "Town vs United",
    participants: [],
    startsAt: "2026-12-31T17:00:00Z",
    homeScore: 2,
    awayScore: 1,
    state: { code: "FT" },
    isLive: false,
  };
  api.favorites.mockResolvedValueOnce({
    data: [{ entityType: "player", entityId: 8, name: "A. Robinson", recentSquad: "Fulham" }],
  });
  api.listFollows.mockResolvedValueOnce({
    data: [
      { fixtureId: 42, fixture, notificationsEnabled: true, liveAlertsDuringQuietHours: false },
    ],
  });
  api.feed.mockResolvedValueOnce({ data: [{ fixture, reasons: ["favorite_team"] }] });
  api.history.mockResolvedValueOnce({
    data: [
      {
        id: "n",
        status: "suppressed",
        title: "Team news",
        body: "Update",
        category: "breaking_news",
        language: "th",
        articleId: "story",
        createdAt: "2026-12-31T16:00:00Z",
      },
    ],
    nextCursor: null,
  });
  await act(async () => root.render(<CommunityDashboard en />));
  expect(document.body.textContent).not.toMatch(/[ก-๛]/);
  expect(document.body.textContent).toContain("Favorite team");
  expect(document.body.textContent).toContain("In-app only");
  expect(document.querySelector('a[href="/player/8?language=en"]')?.textContent).toContain(
    "Fulham",
  );
  expect(document.querySelectorAll('a[href="/match/42?language=en"]')).toHaveLength(2);
  expect(document.querySelector('a[href="/explore?language=en"]')).toBeTruthy();
  expect(document.querySelector('a[href*="story"]')?.getAttribute("href")).not.toContain(
    "language=en",
  );
  await act(async () => document.getElementById("community-pref-goal")!.click());
  await act(async () => button("Save").click());
  expect(api.save).toHaveBeenCalledWith({ goal: false }, ownerRequest);
  expect(document.body.textContent).toContain("Notification settings saved");
});

it("translates partial failures without discarding unsaved edits or restarting requests", async () => {
  api.favorites.mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<CommunityDashboard />));
  await act(async () => document.getElementById("community-pref-goal")!.click());
  await act(async () => root.render(<CommunityDashboard en />));
  expect(document.body.textContent).toContain("Could not load favorites");
  expect(document.body.textContent).not.toMatch(/[ก-๛]/);
  expect(document.getElementById("community-pref-goal")?.getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(api.read).toHaveBeenCalledTimes(1);
  await act(async () => button("Retry").click());
  expect(api.favorites).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).not.toContain("Could not load favorites");
});

it.each(["notification-history", "followed-matches"])(
  "changes only the language in place, including when returning to a cached #%s",
  async (section) => {
    const previous = window.location.href;
    try {
      const path = "/community?language=en#" + section;
      window.history.replaceState(null, "", path);
      const renderPage = async () => {
        const page = await CommunityPage();
        await act(async () => root.render(page));
      };
      await renderPage();
      await act(async () => document.getElementById("community-pref-goal")!.click());
      for (const lang of ["th", "en"]) {
        const link = document.querySelector<HTMLAnchorElement>("main a[hreflang=" + lang + "]")!;
        await act(async () => link.click());
        expect(window.location.pathname + window.location.search + window.location.hash).toBe(
          lang === "th" ? "/community#" + section : path,
        );
        await renderPage();
        expect(document.querySelector("main")?.lang).toBe(lang);
        expect(document.getElementById("community-pref-goal")?.getAttribute("aria-checked")).toBe(
          "false",
        );
      }
      expect(api.read).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, "", previous);
    }
  },
);
