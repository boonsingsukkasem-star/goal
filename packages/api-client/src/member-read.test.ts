import { afterEach, expect, it, vi } from "vitest";
import { memberRead } from "./member-read";

afterEach(() => vi.useRealTimers());
it("bounds an unresponsive read even while a session lookup ignores cancellation", async () => {
  vi.useFakeTimers();
  const owner = new AbortController();
  const read = vi.fn((_signal: AbortSignal) => new Promise(() => {}));
  const stuck = memberRead(owner.signal, read);
  const failure = expect(stuck).rejects.toThrow("timed out");
  await expect(memberRead(owner.signal, async () => 42)).resolves.toBe(42);
  await vi.advanceTimersByTimeAsync(20000);
  await failure;
  expect(read.mock.lastCall?.[0].aborted).toBe(true);
  expect(owner.signal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
it("cancels pending reads at unmount and never starts with a cancelled parent", async () => {
  vi.useFakeTimers();
  const owner = new AbortController();
  const read = vi.fn((_signal: AbortSignal) => new Promise(() => {}));
  const pending = memberRead(owner.signal, read);
  owner.abort();
  await expect(pending).rejects.toThrow("cancelled");
  expect(read.mock.lastCall?.[0].aborted).toBe(true);
  await expect(memberRead(owner.signal, read)).rejects.toThrow("cancelled");
  expect(read).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
it("cleans up on immediate failures and success", async () => {
  vi.useFakeTimers();
  const owner = new AbortController();
  await expect(
    memberRead(owner.signal, () => {
      throw Error("offline");
    }),
  ).rejects.toThrow("offline");
  await expect(memberRead(owner.signal, async () => 9)).resolves.toBe(9);
  expect(vi.getTimerCount()).toBe(0);
});
