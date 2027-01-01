import { authNoticeCode } from "@goal-app/config";

// A failed identity check does not mean the user signed out.
export async function accountRead<T extends { data: unknown; error?: unknown }>(
  request: Promise<T>,
): Promise<
  | { data: T["data"]; reason?: never }
  | { reason: "auth-unavailable" | "auth-rate-limit"; data?: never }
> {
  try {
    const { data, error } = await request;
    const reason = authNoticeCode(error);
    if (reason === "auth-unavailable" || reason === "auth-rate-limit") return { reason };
    return { data };
  } catch {
    return { reason: "auth-unavailable" };
  }
}
