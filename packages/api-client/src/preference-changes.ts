import type { NotificationPreferences, UpdateNotificationPreferencesDto } from "./generated/models";

// A partial update leaves settings changed on another device untouched.
export function preferenceChanges(
  saved: NotificationPreferences,
  edits: UpdateNotificationPreferencesDto,
): UpdateNotificationPreferencesDto {
  const changes = { ...edits };
  if (changes.timezone !== undefined) changes.timezone = changes.timezone.trim();
  for (const key of Object.keys(changes) as (keyof NotificationPreferences)[]) {
    if (changes[key] === undefined || changes[key] === saved[key]) delete changes[key];
  }
  return changes;
}
