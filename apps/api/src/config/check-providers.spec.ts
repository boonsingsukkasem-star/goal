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
  });
});
