import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import postcss from "postcss";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const native = require("../apps/mobile/tailwind.config.js").theme.extend;
const { semantic, typography, radius } = require("../packages/design-tokens/src/tokens.json");
const { expo } = require("../apps/mobile/app.json");
const css = postcss.parse(read("apps/web/src/app/globals.css"));
const vars = new Map();
// ScoreShell overrides the web defaults, including two font stacks.
for (const selector of [":root", "@theme", ".goal-score-shell"]) {
  const collect = (rule) =>
    rule.walkDecls(/^--/, ({ prop, value }) => {
      vars.set(prop.slice(2), value);
    });
  if (selector === "@theme") css.walkAtRules("theme", collect);
  else css.walkRules(selector, collect);
}
const problems = [];
const webShell = read("apps/web/src/components/score/score-shell.tsx");
const mobileShell = read("apps/mobile/components/score-shell.tsx");
const logo = read("apps/web/public/brand/goal-logo.svg");
const paths = (source) => [...source.matchAll(/\bd="([^"]+)"/g)].map((match) => match[1]);
if (!paths(logo).length || JSON.stringify(paths(logo)) !== JSON.stringify(paths(mobileShell))) {
  problems.push("Mobile GOAL logo paths differ from the web logo");
}
const webTabs = [...webShell.matchAll(/href: "([^"]+)", icon: \w+, label: "([^"]+)"/g)].map(
  ([, url, label]) => [url, label],
);
const nativeTabs = [...mobileShell.matchAll(/\["([^"]+)", \w+, "([^"]+)",/g)].map(
  ([, url, label]) => [url, label],
);
if (!webTabs.length || JSON.stringify(webTabs) !== JSON.stringify(nativeTabs)) {
  problems.push("Check the order, routes and Thai labels of the mobile navigation against the web");
}
function expect(name, actual, expected) {
  if (expected == null || actual !== expected)
    problems.push(name + " is " + actual + ", expected " + expected);
}
const roles = {
  background: "background",
  surface: "surface",
  surfaceElevated: "surface-elevated",
  border: "border",
  foreground: "foreground",
  foregroundWarm: "foreground-warm",
  muted: "muted-foreground",
  primary: "primary",
  onPrimary: "primary-foreground",
  accent: "accent",
  onAccent: "accent-foreground",
  danger: "destructive",
  success: "success",
};
// These two surfaces are Tailwind arbitrary colors in the web components.
for (const [role, source] of [
  ["navigation", webShell],
  ["league", read("apps/web/src/app/fixtures/fixtures-browser.tsx")],
]) {
  const color = source.match(/bg-\[(#[0-9a-f]{6})\]/i)?.[1].toUpperCase();
  expect(role, semantic[role], color);
  expect("NativeWind " + role, native.colors[role], color);
}
for (const [role, cssName] of Object.entries(roles)) {
  const value = vars.get(cssName)?.toUpperCase();
  expect(role, semantic[role], value);
  expect("NativeWind " + role, native.colors[role === "muted" ? "muted" : cssName], value);
}
const layout = read("apps/mobile/app/_layout.tsx").match(/useFonts\(\{([^}]+)\}/)?.[1] ?? "";
for (const [role, name, weight] of [
  ["headline", "headline", "400Regular"],
  ["label", "label", "600SemiBold"],
  ["body", "body", "400Regular"],
  ["body-semibold", "body", "600SemiBold"],
  ["body-thai", "thai", "400Regular"],
  ["headline-thai", "thai", "700Bold"],
]) {
  const stack = vars
    .get("font-" + (name === "thai" ? "body" : name))
    ?.match(/^var\(--(.+)\)$/)?.[1];
  const family = vars.get(stack)?.split(",")[name === "thai" ? 1 : 0]?.trim().replaceAll('"', "");
  expect("Font " + name, typography[name], family);
  const id = family?.replaceAll(" ", "") + "_" + weight;
  expect(role, native.fontFamily[role]?.[0], id);
  if (
    !layout
      .split(",")
      .map((x) => x.trim())
      .includes(id)
  )
    problems.push("Font not loaded in Expo: " + id);
}
const base = parseFloat(vars.get("radius")) * 16;
for (const size of ["sm", "md", "lg", "xl"]) {
  const expr = vars.get("radius-" + size);
  const offset = expr?.match(/([+-]) (\d+)px/);
  const px =
    expr === "var(--radius)" ? base : offset ? base + Number(offset[1] + offset[2]) : undefined;
  expect("Radius " + size, radius[size], px);
  expect("NativeWind rounded-" + size, native.borderRadius?.[size], px + "px");
}
const plugin = (name) => expo.plugins.find((p) => p[0] === name)?.[1];
expect("Splash", plugin("expo-splash-screen")?.backgroundColor, semantic.background);
expect("Adaptive icon", expo.android.adaptiveIcon.backgroundColor, semantic.background);
expect("Notifications", plugin("expo-notifications")?.color, semantic.primary);

function luminance(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((pair) => {
      const c = parseInt(pair, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
for (const [fg, bg] of [
  ["onPrimary", "primary"],
  ["onAccent", "accent"],
  ["onAccent", "danger"],
  ...["foreground", "foregroundWarm", "muted", "primary", "accent"].flatMap((fg) =>
    ["background", "surface", "surfaceElevated", "navigation", "league"].map((bg) => [fg, bg]),
  ),
]) {
  const [a, b] = [fg, bg].map((key) => luminance(semantic[key])).sort((a, b) => a - b);
  if ((b + 0.05) / (a + 0.05) < 4.5) problems.push("Insufficient contrast for " + fg + " on " + bg);
}
for (const dir of ["app", "components", "lib"]) {
  const root = "apps/mobile/" + dir + "/";
  for (const file of readdirSync(new URL("../" + root, import.meta.url), { recursive: true })) {
    if (!/\.[jt]sx?$/.test(file)) continue;
    if (
      /#[a-f0-9]{3,8}\b|\b(?:text|bg|border)-(?:black|white|[a-z]+-\d{2,3})\b|\brounded-\[\d+px\]/i.test(
        read(root + file),
      )
    )
      problems.push("Use theme tokens in " + root + file);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    "Mobile theme matches the web score shell. Logo, navigation, fonts, contrast, radii and Expo colors passed.",
  );
