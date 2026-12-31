import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { expect, it } from "vitest";
import { config } from "./proxy";

it.each(["/login", "/login?mode=reset", "/login?mode=forgot", "/auth/callback", "/account"])(
  "runs session refresh before rendering %s",
  (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
  },
);
