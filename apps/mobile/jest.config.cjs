const preset = require("jest-expo/jest-preset");

// Expo Router's URI decoder and the SVG selector engine ship ES modules.
// Preserve the rest of Expo's preset, including its Reanimated exclusions.
const esm =
  "decode-uri-component|css-select|css-what|domutils|domhandler|dom-serializer|domelementtype|boolbase|nth-check|entities";
module.exports = {
  ...preset,
  maxWorkers: 2,
  transformIgnorePatterns: preset.transformIgnorePatterns.map((pattern) =>
    pattern.replace("/node_modules/(?!(", `/node_modules/(?!(${esm}|`),
  ),
};
