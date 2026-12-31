const baseUrl = (process.env.NEWS_CRON_URL ?? "http://localhost:4000").replace(/\/$/, "");
const secret = process.env.CRON_SECRET;
const retry = process.argv.includes("--retry-refused");

if (!secret || secret.length < 16) {
  console.error("Set CRON_SECRET in apps/api/.env before running the News Cron.");
  process.exitCode = 1;
} else {
  try {
    const path = retry ? "/v1/internal/cron/news/retry-refused" : "/v1/internal/cron/news";
    const response = await fetch(`${baseUrl}${path}`, {
      method: retry ? "POST" : "GET",
      headers: { authorization: `Bearer ${secret}` },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const requestId = result?.error?.requestId;
      const trace =
        typeof requestId === "string" && /^[a-f\d-]{36}$/i.test(requestId)
          ? ` (request ${requestId})`
          : "";
      console.error(`News Cron returned HTTP ${response.status}${trace}`);
      process.exitCode = 1;
    } else if (!Number.isSafeInteger(result?.enqueued) || result.enqueued < 0) {
      console.error(
        "Unexpected response from News Cron. Check NEWS_CRON_URL and deployment access.",
      );
      process.exitCode = 1;
    } else {
      console.log(
        result.skipped
          ? "News scheduler skipped this run."
          : `News queue submissions accepted (including duplicates): ${result.enqueued}`,
      );
      console.log("Run pnpm news:status to check worker outcomes and published stories.");
    }
  } catch {
    console.error(
      "Could not reach News Cron. Check NEWS_CRON_URL or start the local API with pnpm dev:api.",
    );
    process.exitCode = 1;
  }
}
