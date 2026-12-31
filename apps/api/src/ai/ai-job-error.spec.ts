import { describe, expect, it } from "vitest";
import { sanitizeAiJobError } from "./ai-job-error";

describe("AI job errors", () => {
  it("identifies an invalid API key separately from an expired one", () => {
    const failure = sanitizeAiJobError({
      status: 401,
      code: "invalid_api_key",
      message: "Bad sk-private",
    });
    expect(failure).toMatchObject({ message: "OPENAI_KEY_INVALID", retryable: false });
    expect(failure.stack).not.toContain("sk-private");
  });
  it.each([
    { status: 401, code: "expired_secret_key", message: "Secret sk-private expired" },
    { status: 401, error: { code: "expired_secret_key", message: "Secret sk-private expired" } },
    { error: { code: "expired_secret_key" } },
  ])("reports expired keys without retrying or retaining the provider payload", (input) => {
    const failure = sanitizeAiJobError(input);
    expect(failure).toMatchObject({ message: "OPENAI_KEY_EXPIRED", retryable: false });
    expect(sanitizeAiJobError(failure)).toBe(failure);
    expect(failure.stack).not.toContain("sk-private");
    expect(JSON.stringify(failure)).not.toContain("sk-private");
  });

  it.each([401, 403])("keeps other access failures generic for HTTP %i", (status) => {
    expect(sanitizeAiJobError({ status, code: "access_denied" })).toMatchObject({
      message: "OPENAI_ACCESS_DENIED",
      retryable: false,
    });
  });

  it.each([
    { status: 429, code: "insufficient_quota" },
    { status: 429, code: "credit_balance_exhausted" },
    { status: 429, error: { code: "credit_balance_exhausted" } },
    { status: 429, error: { type: "insufficient_quota" } },
    { status: 429, message: "429 You exceeded your current quota, please check billing" },
    new Error("429 You have no credits remaining. Add credits to continue using the API at …"),
    { status: 400, code: "billing_hard_limit_reached" },
  ])("stops the queue on hard quota exhaustion", (input) => {
    const error = sanitizeAiJobError(input);
    expect(error.message).toBe("OPENAI_QUOTA_EXHAUSTED");
    expect(error.retryable).toBe(false);
    expect(sanitizeAiJobError(error)).toBe(error);
  });

  it.each([
    [{ status: 429, code: "rate_limit_exceeded" }, "OPENAI_RATE_LIMITED"],
    [{ status: 503, message: "Bearer sk-test" }, "OPENAI_UNAVAILABLE"],
    [new Error("provider internal sk-test"), "GENERATION_FAILED"],
  ])("keeps transient errors retryable without retaining provider text", (input, message) => {
    const error = sanitizeAiJobError(input);
    expect(error.retryable).toBe(true);
    expect(error.message).toBe(message);
    expect(error.stack).not.toContain("sk-test");
  });
});
