const { createHash } = require("node:crypto");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// Expo inlines public settings. A cached native transform can otherwise retain a
// local API URL when exporting for production from the same checkout.
const publicSettings = Object.keys(process.env)
  .filter((key) => key.startsWith("EXPO_PUBLIC_"))
  .sort()
  .map((key) => [key, process.env[key]]);
const settingsHash = createHash("sha256").update(JSON.stringify(publicSettings)).digest("hex");
config.cacheVersion = `${config.cacheVersion}:${settingsHash}`;

module.exports = withNativeWind(config, { input: "./global.css" });
