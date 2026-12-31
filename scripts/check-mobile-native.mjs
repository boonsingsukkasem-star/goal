import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const mobile = new URL("../apps/mobile/", import.meta.url);
const require = createRequire(new URL("package.json", mobile));
const cli = require.resolve("expo/bin/cli");

// Check the effective native manifests after config plugins, without building
// the projects, loading developer credentials or contacting EAS.
function inspect(profile) {
  const output = execFileSync(process.execPath, [cli, "config", "--type", "introspect", "--json"], {
    cwd: mobile,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CI: "1",
      EXPO_OFFLINE: "1",
      EXPO_NO_TELEMETRY: "1",
      EXPO_NO_DOTENV: "1",
      EAS_BUILD_PROFILE: profile,
    },
    encoding: "utf8",
  });
  return JSON.parse(output)._internal.modResults;
}

const { android, ios } = inspect("prod");
const app = android.manifest.manifest.application[0];
assert.equal(app.$["android:fullBackupContent"], "@xml/secure_store_backup_rules");
assert.equal(app.$["android:dataExtractionRules"], "@xml/secure_store_data_extraction_rules");
assert.equal(
  app["meta-data"].find((item) =>
    item.$["android:name"].endsWith(".default_notification_channel_id"),
  )?.$["android:value"],
  "match-updates",
);
assert.ok(
  app.activity.some((activity) =>
    activity["intent-filter"]?.some((filter) =>
      filter.data?.some((item) => item.$["android:scheme"] === "goal"),
    ),
  ),
  "Android must accept goal://auth/callback",
);
assert.ok(ios.infoPlist.CFBundleURLTypes.some((type) => type.CFBundleURLSchemes.includes("goal")));
assert.equal(ios.entitlements["aps-environment"], "production");
assert.equal(inspect("development").ios.entitlements["aps-environment"], "development");
console.log("Native backup rules, push configuration and GOAL callback schemes passed.");
