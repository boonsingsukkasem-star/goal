// The queue and dead-letter store must never receive raw provider bodies, which
// can include parts of API keys or account-specific billing links.
class AiJobError extends Error {
  constructor(
    code: string,
    readonly retryable = true,
  ) {
    super(code);
    this.name = "AiJobError";
  }
}

export function sanitizeAiJobError(cause: unknown): AiJobError {
  if (cause instanceof AiJobError) return cause;
  if (!cause || typeof cause !== "object") return new AiJobError("GENERATION_FAILED");
  const error = cause as {
    code?: unknown;
    error?: { code?: unknown; type?: unknown };
    message?: unknown;
    status?: unknown;
    type?: unknown;
  };
  const message = typeof error.message === "string" ? error.message : "";
  const rateLimited = error.status === 429 || message.startsWith("429 ");
  const codes = [error.code, error.type, error.error?.code, error.error?.type];
  if (codes.includes("expired_secret_key")) return new AiJobError("OPENAI_KEY_EXPIRED", false);
  if (codes.includes("invalid_api_key")) return new AiJobError("OPENAI_KEY_INVALID", false);
  if (
    codes.some(
      (code) =>
        code === "insufficient_quota" ||
        code === "credit_balance_exhausted" ||
        code === "billing_hard_limit_reached" ||
        code === "insufficient_credits",
    ) ||
    (rateLimited &&
      /no credits remaining|exceeded your current quota|insufficient credits/i.test(message))
  ) {
    return new AiJobError("OPENAI_QUOTA_EXHAUSTED", false);
  }
  if (rateLimited) return new AiJobError("OPENAI_RATE_LIMITED");
  if (error.status === 401 || error.status === 403)
    return new AiJobError("OPENAI_ACCESS_DENIED", false);
  if (
    typeof error.status === "number" &&
    error.status >= 500 &&
    !(cause instanceof Error && "getStatus" in cause)
  ) {
    return new AiJobError("OPENAI_UNAVAILABLE");
  }
  if (
    error.code === "ETIMEDOUT" ||
    (cause instanceof Error && cause.name === "APIConnectionTimeoutError")
  )
    return new AiJobError("OPENAI_TIMEOUT");
  return new AiJobError("GENERATION_FAILED");
}
