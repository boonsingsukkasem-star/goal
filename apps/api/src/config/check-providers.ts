import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { sanitizeAiJobError } from "../ai/ai-job-error";

type Settings = Record<string, string | undefined>;

async function footballStatus({ API_FOOTBALL_API_KEY: key }: Settings) {
  if (!key) return { ok: false, code: "API_FOOTBALL_KEY_MISSING" };
  try {
    const response = await fetch("https://v3.football.api-sports.io/status", {
      headers: { "x-apisports-key": key },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json();
    const { subscription, requests } = body.response ?? {};
    if (!response.ok || Object.keys(body.errors ?? {}).length || subscription?.active !== true)
      return { ok: false, http: response.status, code: "API_FOOTBALL_ACCESS_UNAVAILABLE" };
    return {
      ok: true,
      plan: subscription.plan === "Free" ? "Free" : "Paid",
      used: Number(requests?.current),
      limit: Number(requests?.limit_day),
    };
  } catch {
    return { ok: false, code: "API_FOOTBALL_STATUS_UNAVAILABLE" };
  }
}

async function modelStatus({ OPENAI_API_KEY: key, OPENAI_MODEL: model = "gpt-5.6-sol" }: Settings) {
  if (!key) return { ok: false, code: "OPENAI_KEY_MISSING" };
  if (/^proj[_-]/.test(key)) return { ok: false, code: "OPENAI_PROJECT_ID_INSTEAD_OF_KEY" };
  try {
    const response = await fetch(`https://api.openai.com/v1/models/${encodeURIComponent(model)}`, {
      headers: { Authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json();
    if (response.ok && body.id === model) return { ok: true, check: "model_access" };
    const code =
      response.status === 404
        ? "OPENAI_MODEL_UNAVAILABLE"
        : sanitizeAiJobError({ status: response.status, error: body.error }).message;
    return { ok: false, http: response.status, code };
  } catch {
    return { ok: false, code: "OPENAI_STATUS_UNAVAILABLE" };
  }
}

export async function checkProviders(env: Settings) {
  const [football, openai] = await Promise.all([footballStatus(env), modelStatus(env)]);
  return { football, openai };
}

if (require.main === module) {
  // Read the same file the developer just edited, even if the shell has older credentials.
  void Promise.resolve()
    .then(() => checkProviders(parseEnv(readFileSync(".env", "utf8"))))
    .then(({ football, openai }) => {
      console.log("API-Football", football);
      console.log("OpenAI", openai);
      if (openai.code === "OPENAI_PROJECT_ID_INSTEAD_OF_KEY")
        console.error(
          "Set OPENAI_API_KEY in apps/api/.env to the full secret key from https://platform.openai.com/api-keys",
        );
      if (!football.ok || !openai.ok) process.exitCode = 1;
    })
    .catch(() => {
      console.error("Cannot read apps/api/.env. Check the local provider settings.");
      process.exitCode = 1;
    });
}
