import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { secureSessionStorage as storage } from "@/lib/auth/secure-storage";

const mockStore = new Map<string, string>();
const mockWrite = jest.fn(async (key: string, value: string) => {
  // A native keychain entry is a UTF-8 string, not a sequence of JS code units.
  if (Buffer.byteLength(value) > 1800) throw new Error("oversized");
  mockStore.set(key, Buffer.from(value).toString());
});
jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 7,
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: (key: string, value: string) => mockWrite(key, value),
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key);
  },
}));

describe("native session storage", () => {
  beforeEach(() => {
    mockStore.clear();
    mockWrite.mockClear();
  });

  it("preserves Thai text, a surrogate pair crossing the old boundary and empty values", async () => {
    for (const value of ["ก".repeat(1200), "z".repeat(1799) + "🏟️", ""]) {
      await storage.setItem("session", value);
      expect(await storage.getItem("session")).toBe(value);
    }
  });

  it("keeps the previous session after a failed refresh and removes uncommitted parts", async () => {
    const original = "previous".repeat(420);
    await storage.setItem("session", original);
    const saved = new Map(mockStore);
    mockWrite.mockRejectedValueOnce(new Error("Keychain unavailable"));
    await expect(storage.setItem("session", "next".repeat(800))).rejects.toThrow(
      "Keychain unavailable",
    );
    expect(await storage.getItem("session")).toBe(original);
    expect(mockStore).toEqual(saved);
  });

  it("keeps legacy chunks until the replacement has committed", async () => {
    mockStore.set("goal.session.chunks", "2");
    mockStore.set("goal.session.0", "one");
    mockStore.set("goal.session.1", "two");
    expect(await storage.getItem("session")).toBe("onetwo");
    mockWrite
      .mockImplementationOnce(async (key, value) => {
        mockStore.set(key, value);
      })
      .mockRejectedValueOnce(new Error("Interrupted commit"));
    await expect(storage.setItem("session", "replace")).rejects.toThrow("Interrupted commit");
    expect(await storage.getItem("session")).toBe("onetwo");
    await storage.setItem("session", "replace");
    expect(await storage.getItem("session")).toBe("replace");
    expect([...mockStore.values()]).not.toContain("one");
    await storage.removeItem("session");
    expect(mockStore.size).toBe(0);
  });

  it("serializes a pending write with sign-out on the same account", async () => {
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let started!: () => void;
    const startedWriting = new Promise<void>((resolve) => {
      started = resolve;
    });
    mockWrite.mockImplementationOnce(async (key, value) => {
      started();
      await pending;
      mockStore.set(key, value);
    });
    const write = storage.setItem("session", "old");
    await startedWriting;
    const removal = storage.removeItem("session");
    await storage.setItem("separate", "active");
    resume();
    await Promise.all([write, removal]);
    expect(await storage.getItem("session")).toBeNull();
    expect(await storage.getItem("separate")).toBe("active");
  });

  it("rejects an invalid count and never returns a partial credential", async () => {
    mockStore.set("goal.session.chunks", "4294967296");
    expect(await storage.getItem("session")).toBeNull();
    await storage.removeItem("session");
    mockStore.set("goal.session.chunks", "2");
    mockStore.set("goal.session.0", "partial");
    expect(await storage.getItem("session")).toBeNull();
  });
});
