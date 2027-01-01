import { afterEach, expect, it, vi } from "vitest";
import { ApiRequestError } from "./fetcher";
import { isSessionError, memberRead, memberRequest, MemberChangedError } from "./member-read";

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

it("binds a member action to its owner and never falls back to another session", async () => {
  const session = { user: { id: "fan" }, access_token: "first" };
  const getSession = vi.fn(async () => ({ data: { session }, error: null }));
  const client = { auth: { getSession } };
  const options = await memberRequest("fan", client);
  session.user.id = "second";
  session.access_token = "next";
  expect(options).toEqual({ headers: { authorization: "Bearer first" } });
  await expect(memberRequest("fan", client)).rejects.toThrow(MemberChangedError);
  await expect(memberRequest("second", null)).rejects.toThrow(MemberChangedError);
  session.access_token = "";
  await expect(memberRequest("second", client)).rejects.toThrow(MemberChangedError);
  const controller = new AbortController();
  controller.abort();
  await expect(memberRequest("second", client, controller.signal)).rejects.toThrow("cancelled");
  expect(getSession).toHaveBeenCalledTimes(3);
});

it("distinguishes invalid member sessions from temporary outages and missing stories", () => {
  expect(isSessionError(new MemberChangedError())).toBe(true);
  for (const status of [401, 403, 404, 429, 503])
    expect(isSessionError(new ApiRequestError("failed", status))).toBe([401, 403].includes(status));
  expect(isSessionError(new Error("offline"))).toBe(false);
});
