import { describe, expect, it } from "vitest";
import { sanitizeAiJobError } from "./ai-job-error";

describe("AI job errors", () => {
  it.each([
    { status: 429, code: "insufficient_quota" },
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
