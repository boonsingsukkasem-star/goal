import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const mobile = new URL("../apps/mobile/", import.meta.url);
const require = createRequire(new URL("package.json", mobile));
const cli = require.resolve("expo/bin/cli");

// Check the effective native manifests after config plugins, without building
// the projects, loading developer credentials or contacting EAS.
function inspect(profile, variables = {}) {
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
      ...variables,
    },
    encoding: "utf8",
  });
  const config = JSON.parse(output);
  assert.equal(config.extra.eas.projectId, require("./app.json").expo.extra.eas.projectId);
  return config;
}

const prod = inspect("prod");
assert.deepEqual(prod.extra.pushEnabled, { android: false, ios: false });
const { android, ios } = prod._internal.modResults;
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
const development = inspect("development", { GOAL_IOS_PUSH_ENABLED: "true" });
assert.deepEqual(development.extra.pushEnabled, { android: false, ios: true });
assert.equal(development._internal.modResults.ios.entitlements["aps-environment"], "development");
const firebase = inspect("prod", { GOOGLE_SERVICES_JSON: "./google-services.json" });
assert.deepEqual(firebase.extra.pushEnabled, { android: true, ios: false });
console.log("Native backup rules, push configuration and GOAL callback schemes passed.");
