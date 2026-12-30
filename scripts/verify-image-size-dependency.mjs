import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const lockfile = await readFile(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");
assert.equal(
  /^\s*['"]?image-size@1\.2\.1(?:['":(]|$)/m.test(lockfile),
  false,
  "image-size@1.2.1 was reintroduced. Review CVE-2025-71329 and CVE-2025-71330 before release.",
);

console.log("No image-size@1.2.1 in the workspace dependency graph");
