// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError } from "@goal-app/api-client";
import { AccountDashboard } from "./account-dashboard";

const api = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  getProfile: vi.fn(),
  save: vi.fn(),
  favorites: vi.fn(),
  add: vi.fn(),
  follows: vi.fn(),
  explore: vi.fn(),
  getSession: vi.fn(),
  refresh: vi.fn(),
  onAuthStateChange: vi.fn(),
}));
vi.mock("@/lib/auth/actions", () => ({
  deleteAccount: vi.fn(),
  linkProvider: vi.fn(),
  signOut: vi.fn(),
  requestAccountPasswordReset: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: api.refresh }) }));
vi.mock("@/lib/api-browser", () => ({
  configureGoalBrowserApi: () => ({
    auth: { getSession: api.getSession, onAuthStateChange: api.onAuthStateChange },
  }),
}));
vi.mock("@goal-app/api-client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listMyFavorites: api.favorites,
  addMyFavorite: api.add,
  exploreFootballCatalog: api.explore,
  listMyMatchFollows: api.follows,
  getNotificationPreferences: api.read,
  updateNotificationPreferences: api.save,
  updateMyProfile: api.update,
  getMyProfile: api.getProfile,
}));
const prefs = {
  goal: true,
  redCard: true,
  yellowCard: false,
  aiContext: false,
  allowLiveDuringQuietHours: false,
  halftimeFulltime: true,
  lineup: true,
  kickoffReminder: true,
  newsBreaking: false,
  quietHoursEnabled: true,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  substitution: false,
  timezone: "Asia/Bangkok",
  trendingNews: false,
};
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.resetAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  api.read.mockResolvedValue(prefs);
  api.follows.mockResolvedValue({ data: [] });
  api.getSession.mockResolvedValue({
    data: { session: { user: { id: "fan" }, access_token: "first" } },
  });
  api.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  api.favorites.mockResolvedValue({ data: [] });
  api.save.mockResolvedValue({ ...prefs, goal: false, redCard: false });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function renderAccount(locale = "th", avatarUrl: string | null = null, error?: string) {
  await act(async () => {
    root.render(
      <AccountDashboard
        user={{
          id: "fan",
          avatarUrl,
          createdAt: "2026-01-01T00:00:00Z",
          displayName: "Fan",
          email: "fan@example.invalid",
          locale,
          providers: ["email"],
          timezone: "Asia/Bangkok",
        }}
        feedback={{ updated: false, linked: false, error }}
        enabledProviders={[]}
        profileAvailable
      />,
    );
  });
}

describe("Account identity", () => {
  it.each([
    ["auth-rate-limit", "Too many requests"],
    ["password-sign-out", "all devices"],
    ["callback", "expired"],
    ["session-changed", "account has changed"],
  ])("shows %s in the member's language", async (error, notice) => {
    await renderAccount("en-US", null, error);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(notice);
  });
  it("refreshes visible followed matches using the account token without replacing settings", async () => {
    vi.useFakeTimers();
    const fixture = {
      id: 42,
      name: "United vs City",
      participants: [],
      league: { name: "League" },
      state: { code: "HT" },
      isLive: true,
      homeScore: 1,
      awayScore: 1,
    };
    api.follows
      .mockResolvedValueOnce({ data: [{ fixtureId: 42, fixture }] })
      .mockResolvedValueOnce({
        data: [
          {
            fixtureId: 42,
            fixture: { ...fixture, homeScore: 2, state: { code: "FT" }, isLive: false },
          },
        ],
      });
    await renderAccount();
    expect(container.textContent).toContain("1 : 1");
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(container.textContent).toContain("2 : 1");
    expect(api.follows.mock.lastCall?.[0].headers.authorization).toBe("Bearer first");
    expect(api.read).toHaveBeenCalledTimes(1);
  });
  it("keeps the profile language when opening favorites or followed matches", async () => {
    const fixture = {
      id: 42,
      name: "City vs United",
      participants: [],
      league: { name: "League" },
      state: { code: "FT" },
      isLive: false,
      homeScore: 0,
      awayScore: 1,
    };
    api.follows.mockResolvedValueOnce({ data: [{ fixtureId: 42, fixture }] });
    api.favorites.mockResolvedValueOnce({
      data: ["league", "team", "player"].map((entityType) => ({
        entityId: 21,
        entityType,
        name: "Test " + entityType,
      })),
    });
    await renderAccount("en-US");
    for (const path of ["league/21", "team/21", "player/21", "match/42"]) {
      expect(container.querySelector('a[href="/' + path + '?language=en"]')).toBeTruthy();
    }
    expect(container.querySelector('[aria-label="Unfollow Test team"]')).toBeTruthy();
    expect(container.querySelector("main")?.lang).toBe("en");
    expect(container.textContent).not.toMatch(/[ก-๙]/);
  });
  it("localizes the profile image label and does not load an unsafe provider URL", async () => {
    const load = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    try {
      await renderAccount("en-US", "https://user:password@images.example.org/avatar");
      expect(load).not.toHaveBeenCalledWith("https://user:password@images.example.org/avatar");
      expect(container.querySelector('[aria-label="Profile photo of Fan"]')).not.toBeNull();
    } finally {
      load.mockRestore();
    }
  });
  it("binds every account form to the rendered owner, including the change-password request", async () => {
    await renderAccount();
    await click(button("Edit profile"));
    expect(button("Change password")).toBeDefined();
    const forms = [...container.querySelectorAll("form")];
    expect(forms.length).toBeGreaterThanOrEqual(4);
    for (const form of forms) expect(new FormData(form).get("owner")).toBe("fan");
  });
  it("uses only the fields edited since opening and displays the profile returned by the API", async () => {
    await renderAccount("en-US");
    await click(button("Edit profile"));
    const name = container.querySelector<HTMLInputElement>("#profile-display-name")!;
    name.value = "  New name  ";
    await renderAccount("th-TH");
    api.update.mockResolvedValueOnce({
      id: "fan",
      email: "fan@example.invalid",
      providers: ["email"],
      createdAt: "2026-01-01T00:00:00Z",
      displayName: "Server name",
      avatarUrl: null,
      timezone: "UTC",
      locale: "th-TH",
    });
    await click(button("Save profile"));
    expect(api.update).toHaveBeenCalledExactlyOnceWith(
      { ownerId: "fan", displayName: { before: "Fan", after: "New name" } },
      { headers: { authorization: "Bearer first" } },
    );
    expect(container.querySelector("h1")?.textContent).toBe("Server name");
    await click(button("Edit profile"));
    expect(container.querySelector<HTMLInputElement>("#profile-timezone")?.value).toBe("UTC");
  });
  it("preserves a draft on conflict and refreshes the editor only after confirmation", async () => {
    await renderAccount("en-US");
    await click(button("Edit profile"));
    const input = container.querySelector<HTMLInputElement>("#profile-display-name")!;
    input.value = "My draft";
    api.update.mockRejectedValueOnce({ status: 409 });
    await click(button("Save profile"));
    expect(input.value).toBe("My draft");
    expect(api.getProfile).not.toHaveBeenCalled();
    api.getProfile.mockResolvedValueOnce({
      id: "fan",
      email: "fan@example.invalid",
      providers: ["email"],
      createdAt: "2026-01-01T00:00:00Z",
      displayName: "Elsewhere",
      avatarUrl: null,
      locale: "en-US",
      timezone: "UTC",
    });
    await click(button("Reload latest profile"));
    expect(container.querySelector("h1")?.textContent).toBe("Elsewhere");
    expect(api.update).toHaveBeenCalledTimes(1);
  });
  it("validates a changed avatar and verifies who owns the draft before saving", async () => {
    await renderAccount();
    await click(button("Edit profile"));
    const avatar = container.querySelector<HTMLInputElement>("#profile-avatar-url")!;
    avatar.value = "https://user:pass@example.com/avatar";
    await click(button("Save profile"));
    expect(container.textContent).toContain("ไม่มีชื่อผู้ใช้หรือรหัสผ่าน");
    expect(api.update).not.toHaveBeenCalled();
    avatar.value = "https://example.com/avatar";
    api.getSession.mockResolvedValueOnce({
      data: { session: { user: { id: "other" }, access_token: "other" } },
    });
    await click(button("Save profile"));
    expect(api.update).not.toHaveBeenCalled();
    expect(api.refresh).toHaveBeenCalled();
  });
  it("never loads another user's private data into an old account page", async () => {
    api.getSession.mockResolvedValue({
      data: { session: { user: { id: "other" }, access_token: "second" } },
    });
    await renderAccount();
    expect(api.read).not.toHaveBeenCalled();
    expect(api.favorites).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("fan@example.invalid");
    expect(api.refresh).toHaveBeenCalled();
  });
  it("refuses a stale edit after another tab changed the session even without an auth event", async () => {
    await renderAccount();
    await click(switchFor("Goals"));
    api.getSession.mockResolvedValue({
      data: { session: { user: { id: "other" }, access_token: "second" } },
    });
    await click(button("Save alerts"));
    expect(api.save).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("fan@example.invalid");
    expect(api.refresh).toHaveBeenCalled();
  });
  it("hides the old account and drafts when signed out elsewhere", async () => {
    await renderAccount();
    await click(switchFor("Goals"));
    await act(async () => api.onAuthStateChange.mock.calls[0]![0]("SIGNED_OUT", null));
    expect(container.textContent).not.toContain("fan@example.invalid");
    expect(button("Save alerts")).toBeUndefined();
    expect(api.refresh).toHaveBeenCalled();
  });
  it("rechecks a returning tab when a server action changed cookies without an auth event", async () => {
    await renderAccount();
    api.getSession.mockResolvedValue({
      data: { session: { user: { id: "other" }, access_token: "second" } },
    });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(container.textContent).not.toContain("fan@example.invalid");
    expect(api.refresh).toHaveBeenCalled();
    expect(api.read).toHaveBeenCalledTimes(1);
  });
});
function switchFor(name: string) {
  const label = [...container.querySelectorAll("label")].find((item) => item.textContent === name)!;
  return document.getElementById(label.htmlFor) as HTMLButtonElement;
}
function button(name: string) {
  return [...container.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === name,
  )!;
}
async function click(element: HTMLElement) {
  await act(async () => element.click());
}

describe("Following search", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
  });

  async function search(value: string) {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(310));
  }

  it.each([
    ["th", "ข้อมูลที่บันทึกไว้", "นักเตะ", "ดูผลทั้งหมดใน Explore"],
    ["en-US", "Showing saved results", "Players", "See all results in Explore"],
  ])(
    "keeps partial matches and links to the full query in %s",
    async (locale, saved, missing, link) => {
      api.explore.mockResolvedValueOnce({
        data: [{ id: 42, entityType: "team", name: "River & City United" }],
        message: "แสดงผลจากข้อมูลที่บันทึกไว้",
        unavailableTypes: ["player"],
        nextCursor: "more",
      });
      await renderAccount(locale);
      await search(" River & City ");
      expect(document.querySelector('[role="option"]')?.textContent).toContain(
        "River & City United",
      );
      const footer = document.querySelector<HTMLAnchorElement>('a[href^="/explore?"]');
      expect(footer?.textContent).toContain(link);
      expect(new URL(footer!.href).searchParams.get("q")).toBe("River & City");
      expect(new URL(footer!.href).searchParams.get("language")).toBe(
        locale === "en-US" ? "en" : null,
      );
      expect(footer?.parentElement?.textContent).toContain(saved);
      expect(footer?.parentElement?.textContent).toContain(missing);
    },
  );

  it.each([
    ["th", "ลองใช้ชื่อภาษาอังกฤษ"],
    ["en-US", "Try the English name"],
  ])("keeps Thai input in the full following search in %s", async (locale, hint) => {
    api.explore
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [{ entityType: "team", id: 42, name: "Manchester United" }] });
    await renderAccount(locale);
    await search("ไม่มีชื่อทีม");
    expect(document.body.textContent).toContain(hint);
    await search("แมนยู");
    expect(document.querySelector('[role="option"]')?.textContent).toContain("Manchester United");
    const more = document.querySelector<HTMLAnchorElement>('a[href^="/explore?"]');
    expect(new URL(more!.href).searchParams.get("q")).toBe("แมนยู");
  });
  it("explains a full favorites list without adding the new club", async () => {
    api.explore.mockResolvedValueOnce({ data: [{ id: 42, entityType: "team", name: "River FC" }] });
    api.add.mockRejectedValueOnce(new ApiRequestError("limit", 429, "FAVORITES_FULL"));
    await renderAccount();
    await search("River");
    await click(document.querySelector<HTMLElement>('[role="option"]')!);
    expect(api.add).toHaveBeenCalledWith("team", 42, expect.anything());
    expect(container.textContent).toContain("100 รายการ");
    expect(container.querySelector('a[href="/team/42"]')).toBeNull();
  });
  it("shows countries when selecting, opening and removing same-name leagues", async () => {
    const items = ["England", "Wales"].map((country, i) => ({
      name: "Premier League",
      country,
      id: i + 1,
      entityType: "league",
    }));
    api.explore.mockResolvedValueOnce({ data: items });
    api.favorites.mockResolvedValueOnce({ data: [{ ...items[0], entityId: 1 }] });
    await renderAccount();
    expect(container.querySelector('a[href="/league/1"]')?.textContent).toContain("England");
    expect(container.querySelector('button[aria-label*="Premier League · England"]')).toBeTruthy();
    await search("Premier League");
    const options = Array.from(document.querySelectorAll('[role="option"]'));
    expect(options.map((item) => item.textContent)).toEqual([
      expect.stringContaining("England"),
      expect.stringContaining("Wales"),
    ]);
  });
  it("replaces a failed search with fresh results and no stale warning", async () => {
    api.explore.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      data: [{ id: 43, entityType: "team", name: "United" }],
    });
    await renderAccount("en");
    await search("River");
    expect(document.body.textContent).toContain("Search failed");
    expect(document.querySelector('a[href="/explore?language=en&q=River"]')).toBeTruthy();
    await search("United");
    expect(document.body.textContent).not.toContain("Search failed");
    expect(document.querySelector('[role="option"]')?.textContent).toContain("United");
    expect(document.querySelector('a[href="/explore?language=en&q=River"]')).toBeNull();
  });
});

describe("Account alerts", () => {
  it.each([
    ["start", "22:00"],
    ["end", "07:00"],
  ])("keeps cleared %s time editable after disabling quiet hours", async (field, original) => {
    await renderAccount("en-US");
    const input = container.querySelector<HTMLInputElement>("#quiet-hours-" + field)!;
    async function setTime(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await setTime("");
    await click(switchFor("Quiet Hours"));
    expect(input.disabled).toBe(false);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(container.textContent).toContain("Enter both times");
    expect(button("Save preferences").disabled).toBe(true);
    await setTime(original);
    await click(button("Save preferences"));
    expect(api.save).toHaveBeenCalledWith({ quietHoursEnabled: false }, expect.anything());
    expect(container.textContent).toContain("Notification preferences saved");
    expect(container.textContent).not.toContain("Enter both times");
  });
  it("keeps edits through a failed save and sends only changed settings on retry", async () => {
    api.save.mockRejectedValueOnce(new Error("offline"));
    await renderAccount();
    await click(switchFor("Goals"));
    await click(button("Save alerts"));
    expect(api.save).toHaveBeenCalledWith(
      { goal: false },
      { headers: { authorization: "Bearer first" } },
    );
    expect(switchFor("Goals").getAttribute("aria-checked")).toBe("false");
    await click(button("Save preferences"));
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(switchFor("Red Cards").getAttribute("aria-checked")).toBe("false");
    expect(button("Save alerts").disabled).toBe(true);
  });
  it("enables loaded preferences immediately while a stalled category times out", async () => {
    vi.useFakeTimers();
    api.favorites.mockReturnValueOnce(new Promise(() => {}));
    await renderAccount();
    const signal = api.favorites.mock.lastCall?.[0].signal;
    expect(switchFor("Goals").hasAttribute("disabled")).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(20_001));
    expect(signal.aborted).toBe(true);
    expect(container.textContent).toContain("โหลดข้อมูลไม่สำเร็จ");
    await click(switchFor("Goals"));
    expect(button("Save alerts").disabled).toBe(false);
    await click(button("ลองใหม่"));
    expect(switchFor("Goals").getAttribute("aria-checked")).toBe("false");
  });
  it("applies new values to untouched fields after retrying a failed section", async () => {
    api.favorites.mockRejectedValueOnce(new Error("offline"));
    await renderAccount();
    await click(switchFor("Red Cards"));
    await click(switchFor("Red Cards"));
    expect(button("Save alerts").disabled).toBe(true);
    await click(switchFor("Goals"));
    api.read.mockResolvedValue({ ...prefs, redCard: false });
    await click(button("ลองใหม่"));
    expect(switchFor("Red Cards").getAttribute("aria-checked")).toBe("false");
    expect(switchFor("Goals").getAttribute("aria-checked")).toBe("false");
    await click(button("Save alerts"));
    expect(api.save).toHaveBeenCalledWith(
      { goal: false },
      { headers: { authorization: "Bearer first" } },
    );
  });
});
