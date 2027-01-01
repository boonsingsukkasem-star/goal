// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useCommunityUser } from "./use-community-user";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), onAuthStateChange: vi.fn() }));
vi.mock("@/lib/api-browser", () => ({ configureGoalBrowserApi: () => ({ auth }) }));
function Owner() {
  return <div>{useCommunityUser() ?? "guest"}</div>;
}

it("syncs cookie-only changes on return without replacing a newer auth event", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const unsubscribe = vi.fn();
  const session = (id: string) => ({ user: { id } });
  auth.onAuthStateChange.mockImplementation((listener) => {
    listener("INITIAL_SESSION", session("original"));
    return { data: { subscription: { unsubscribe } } };
  });
  try {
    await act(async () => root.render(<Owner />));
    expect(host.textContent).toBe("original");
    auth.getSession.mockResolvedValueOnce({ data: { session: session("switched") } });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host.textContent).toBe("switched");
    let resolve!: (v: unknown) => void;
    auth.getSession.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => {
      auth.onAuthStateChange.mock.calls[0]![0]("SIGNED_OUT", null);
      resolve({ data: { session: session("stale") } });
    });
    expect(host.textContent).toBe("guest");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  window.dispatchEvent(new Event("focus"));
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(auth.getSession).toHaveBeenCalledTimes(2);
});
