import { createHash } from "node:crypto";
import { authReturnPath } from "./return-path";

export const resetOwnerCookie = "goal-reset-owner";
export const callbackCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  maxAge: 3600,
  path: "/auth/callback",
} as const;

export type CallbackIntent =
  | { kind: "signup" | "resend" | "recovery" | "link"; owner: string; next: string }
  | { kind: "oauth"; next: string };

// The reset request has an email but no verified user ID. Keep the address
// out of URLs and cookie values. This comparison only scopes the return path.
export function emailOwner(email: string) {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

export function readIntent(raw: string | undefined): CallbackIntent | null {
  if (!raw) return null;
  try {
    const { kind, owner, next } = JSON.parse(raw);
    if (kind === "oauth") return { kind, next: authReturnPath(next) };
    if (
      ["signup", "resend", "recovery", "link"].includes(kind) &&
      typeof owner === "string" &&
      owner
    ) {
      return { kind, owner, next: authReturnPath(next) };
    }
  } catch {
    // An absent or malformed preference must not block a valid sign-in.
  }
  return null;
}

export function withReturnPath(path: string, next: string) {
  return next === "/account" ? path : path + "&next=" + encodeURIComponent(next);
}
