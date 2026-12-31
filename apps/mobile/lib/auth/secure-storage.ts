import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const chunkBytes = 1800;
const maxChunks = 256;
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
type Version = { slot: "" | "a." | "b."; count: number };

function splitValue(value: string) {
  const chunks: string[] = [];
  let part = "";
  let used = 0;
  // Iterate by code point so native string conversion never sees half an emoji.
  for (const character of value) {
    const code = character.codePointAt(0)!;
    const bytes = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (used + bytes > chunkBytes) {
      chunks.push(part);
      if (chunks.length >= maxChunks) throw new RangeError("Secure value too large");
      part = "";
      used = 0;
    }
    part += character;
    used += bytes;
  }
  chunks.push(part);
  return chunks;
}

// Existing installations stored a numeric count and unversioned parts.
async function current(base: string): Promise<Version | null> {
  const raw = await SecureStore.getItemAsync(`${base}.chunks`);
  const match = /^(?:(a\.|b\.))?([1-9]\d{0,2})$/.exec(raw ?? "");
  if (!match || Number(match[2]) > maxChunks) return null;
  return { slot: match[1] === "a." || match[1] === "b." ? match[1] : "", count: Number(match[2]) };
}

function parts(base: string, version: Version) {
  return Array.from({ length: version.count }, (_, i) => `${base}.${version.slot}${i}`);
}

async function erase(base: string, version: Version) {
  const results = await Promise.allSettled(
    parts(base, version).map((key) => SecureStore.deleteItemAsync(key)),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}

// Serialize only the same key. In particular, sign-out must follow any refresh
// already writing, and readers must never mix parts from different sessions.
const operations = new Map<string, Promise<void>>();
function serialized<T>(key: string, task: (base: string) => Promise<T>) {
  const base = `goal.${key.replace(/[^A-Za-z0-9._-]/g, "_")}`;
  const result = (operations.get(base) ?? Promise.resolve()).then(() => task(base));
  const release = () => {
    if (operations.get(base) === tail) operations.delete(base);
  };
  const tail = result.then(release, release);
  operations.set(base, tail);
  return result;
}

export const secureSessionStorage = {
  async getItem(key: string): Promise<string | null> {
    if (Platform.OS === "web") return globalThis.localStorage?.getItem(key) ?? null;
    return serialized(key, async (base) => {
      const version = await current(base);
      if (!version) return null;
      const chunks = await Promise.all(
        parts(base, version).map((name) => SecureStore.getItemAsync(name)),
      );
      return chunks.every((chunk) => chunk !== null) ? chunks.join("") : null;
    });
  },
  async removeItem(key: string): Promise<void> {
    if (Platform.OS === "web") {
      globalThis.localStorage?.removeItem(key);
      return;
    }
    await serialized(key, async (base) => {
      const version = await current(base);
      await SecureStore.deleteItemAsync(`${base}.chunks`);
      if (version) await erase(base, version);
    });
  },
  async setItem(key: string, value: string): Promise<void> {
    if (Platform.OS === "web") {
      globalThis.localStorage?.setItem(key, value);
      return;
    }
    await serialized(key, async (base) => {
      const chunks = splitValue(value);
      const previous = await current(base);
      const next: Version = { slot: previous?.slot === "a." ? "b." : "a.", count: chunks.length };
      // The manifest is the only commit point. Leave the old value intact
      // until all parts have been stored and the manifest has been replaced.
      try {
        const results = await Promise.allSettled(
          parts(base, next).map((name, i) => SecureStore.setItemAsync(name, chunks[i]!, options)),
        );
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw failure.reason;
        await SecureStore.setItemAsync(`${base}.chunks`, next.slot + next.count, options);
      } catch (error) {
        await erase(base, next).catch(() => undefined);
        throw error;
      }
      if (previous) await erase(base, previous).catch(() => undefined);
    });
  },
};
