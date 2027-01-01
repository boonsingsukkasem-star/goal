// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AppChrome } from "./score-shell";

const query = vi.hoisted(() => vi.fn(() => new URLSearchParams()));
vi.mock("next/navigation", () => ({ usePathname: () => "/news", useSearchParams: query }));

it.each(["language=en&tab=trending", "language=th", "language=en&language=th", "newsLanguage=en"])(
  "carries only the active page language across both menus (%s)",
  (params) => {
    query.mockReturnValue(new URLSearchParams(params));
    const en = params.startsWith("language=en&tab");
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <AppChrome>
        <main />
      </AppChrome>,
    );
    for (const route of ["/community", "/news", "/compare", "/explore"]) {
      const links = [...host.querySelectorAll("a")].filter((a) => a.pathname === route);
      expect(links.length).toBe(2);
      for (const link of links) expect(link.search).toBe(en ? "?language=en" : "");
    }
    expect(host.querySelector("nav:last-child a:last-child")?.textContent).toBe(
      en ? "Community" : "ชุมชน",
    );
  },
);
