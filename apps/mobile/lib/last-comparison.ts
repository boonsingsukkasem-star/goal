import type { FootballComparisonOptionsResponseDataItem as Item } from "@goal-app/api-client";

import { secureSessionStorage } from "@/lib/auth/secure-storage";
import { footballRouteId, isUuid } from "@/lib/route-ids";

export type LastComparison = {
  owner: string;
  comparisonId: string;
  language: "th" | "en";
  left: Item;
  right: Item;
};

const key = "last-ai-comparison";
// Serialize against auth changes so a slow SecureStore write cannot outlive sign-out.
let lastOperation = Promise.resolve();
function serial<T>(action: () => Promise<T>) {
  const task = lastOperation.then(action);
  lastOperation = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

function restoreItem(value: Partial<Item>): Item | null {
  const id = footballRouteId(value?.id);
  if (!id) return null;
  if (
    value.entityType === "team" &&
    typeof value.name === "string" &&
    value.name.trim() &&
    value.name.length <= 200
  ) {
    return {
      entityType: "team",
      id,
      name: value.name,
      imageUrl: null,
      shortCode: null,
      founded: null,
    };
  }
  if (
    value.entityType === "player" &&
    typeof value.displayName === "string" &&
    value.displayName.trim() &&
    value.displayName.length <= 200
  ) {
    return {
      entityType: "player",
      id,
      displayName: value.displayName,
      imageUrl: null,
      dateOfBirth: null,
    };
  }
  return null;
}

function parse(value: LastComparison, owner: string | undefined): LastComparison | null {
  if (
    !owner ||
    owner !== value?.owner ||
    !isUuid(value.comparisonId) ||
    (value.language !== "en" && value.language !== "th")
  )
    return null;
  const left = restoreItem(value.left);
  const right = restoreItem(value.right);
  if (!left || !right || left.id === right.id || left.entityType !== right.entityType) return null;
  return { owner, comparisonId: value.comparisonId, language: value.language, left, right };
}

export function readLastComparison(owner: string | undefined, forgetId?: string) {
  return serial(async () => {
    const raw = await secureSessionStorage.getItem(key);
    if (!raw) return null;
    let saved: LastComparison | null = null;
    try {
      saved = parse(JSON.parse(raw), owner);
    } catch {
      // Ignore malformed or obsolete app data.
    }
    if (!saved || saved.comparisonId === forgetId) {
      await secureSessionStorage.removeItem(key);
      return null;
    }
    return saved;
  }).catch(() => null);
}

export function saveLastComparison(job: LastComparison) {
  // Persist only the identifiers and public labels. The API rechecks ownership on every read.
  const saved = parse(job, job.owner);
  if (!saved) return;
  void serial(() => secureSessionStorage.setItem(key, JSON.stringify(saved))).catch(
    () => undefined,
  );
}
