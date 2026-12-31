import { afterEach, describe, expect, it, vi } from "vitest";
import { checkProviders } from "./check-providers";

const football = {
  errors: [],
  response: {
    subscription: { active: true, plan: "Free" },
    requests: { current: 8, limit_day: 100 },
  },
};
const env = {
  API_FOOTBALL_API_KEY: "private-football",
  OPENAI_API_KEY: "private-openai",
  OPENAI_MODEL: "test-model",
};
afterEach(() => vi.unstubAllGlobals());

describe("provider checks", () => {
  it("reports both providers independently and does not submit project IDs", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(football));
    vi.stubGlobal("fetch", fetch);
    const result = await checkProviders({ ...env, OPENAI_API_KEY: "proj_private" });
    expect(result).toMatchObject({
      football: { ok: true, plan: "Free", used: 8, limit: 100 },
      openai: { ok: false, code: "OPENAI_PROJECT_ID_INSTEAD_OF_KEY" },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("detects API-Football HTTP 200 access errors and expired OpenAI keys without printing bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("football")
          ? Response.json({ ...football, errors: { access: "private-football" } })
          : Response.json(
              { error: { code: "expired_secret_key", message: "private-openai" } },
              { status: 401 },
            ),
      ),
    );
    const result = await checkProviders(env);
    expect(result).toMatchObject({
      football: { ok: false },
      openai: { ok: false, code: "OPENAI_KEY_EXPIRED" },
    });
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("uses the configured model metadata only and never follows redirects", async () => {
    const fetch = vi.fn(async (url: string) =>
      Response.json(url.includes("football") ? football : { id: "test-model" }),
    );
    vi.stubGlobal("fetch", fetch);
    expect((await checkProviders(env)).openai).toMatchObject({ ok: true });
    expect(fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/models/test-model",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("can explicitly test one small generation and never exposes the prompt or response", async () => {
    const fetch = vi.fn(async (url: string, _init?: RequestInit) =>
      Response.json(
        url.includes("football")
          ? football
          : {
              status: "completed",
              output: [
                { type: "message", content: [{ type: "output_text", text: "private-response" }] },
              ],
            },
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const result = await checkProviders(env, { generate: true });
    expect(result.openai).toEqual({ ok: true, check: "generation" });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(fetch).toHaveBeenCalledTimes(2);
    const [, init] = fetch.mock.calls.find(
      ([url]) => url === "https://api.openai.com/v1/responses",
    )!;
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "test-model",
      max_output_tokens: 100,
      store: false,
    });
  });

  it.each([
    [
      429,
      { error: { code: "credit_balance_exhausted", message: "private-quota" } },
      "OPENAI_QUOTA_EXHAUSTED",
    ],
    [429, { error: { code: "rate_limit_exceeded" } }, "OPENAI_RATE_LIMITED"],
    [200, { status: "incomplete", output: [] }, "OPENAI_GENERATION_INCOMPLETE"],
    [200, { status: "completed", output: [] }, "OPENAI_GENERATION_INCOMPLETE"],
  ] as const)(
    "reports unsuccessful generation for HTTP %i without leaking the response",
    async (status, body, code) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          url.includes("football") ? Response.json(football) : Response.json(body, { status }),
        ),
      );
      const result = await checkProviders(env, { generate: true });
      expect(result.openai).toMatchObject({ ok: false, code });
      expect(JSON.stringify(result)).not.toContain("private");
    },
  );
});
