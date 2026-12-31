// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LiveRefresh } from "./live-refresh";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

it("allows a manual retry even with polling off and removes it on success", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<LiveRefresh intervalMs={null} retryable en />));
    expect(container.textContent).toContain("Refresh match details");
    await act(async () => container.querySelector("button")!.click());
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<LiveRefresh intervalMs={null} />));
    expect(container.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
