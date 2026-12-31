import { updateProfileSchema } from "@goal-app/contracts";
import type { UpdateProfileDto, UserProfileDto } from "./generated/models";

type Fields = Pick<UserProfileDto, "avatarUrl" | "displayName" | "locale" | "timezone">;
type Result = { patch: UpdateProfileDto | null } | { error: keyof Fields };

// Both editors keep the exact values seen at edit time. A refresh must not
// turn fields that the member left alone into writes.
export function profileChanges(saved: Fields & { id: string }, draft: Fields): Result {
  const patch: UpdateProfileDto = { ownerId: saved.id };
  const fields = updateProfileSchema.shape;
  const name = draft.displayName?.trim() ?? "";
  if (name !== (saved.displayName?.trim() ?? "")) {
    const change = fields.displayName.safeParse({ before: saved.displayName, after: name });
    if (!change.success) return { error: "displayName" };
    patch.displayName = change.data;
  }
  const image = draft.avatarUrl?.trim() || null;
  if (image !== (saved.avatarUrl?.trim() || null)) {
    const change = fields.avatarUrl.safeParse({ before: saved.avatarUrl, after: image });
    if (!change.success) return { error: "avatarUrl" };
    patch.avatarUrl = change.data;
  }
  if (draft.locale !== saved.locale) {
    const change = fields.locale.safeParse({ before: saved.locale, after: draft.locale });
    if (!change.success) return { error: "locale" };
    patch.locale = change.data;
  }
  if (draft.timezone.trim() !== saved.timezone.trim()) {
    const change = fields.timezone.safeParse({ before: saved.timezone, after: draft.timezone });
    if (!change.success) return { error: "timezone" };
    patch.timezone = change.data;
  }
  return { patch: Object.keys(patch).length > 1 ? patch : null };
}
