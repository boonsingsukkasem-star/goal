import { execFileSync } from "node:child_process";
import console from "node:console";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";
import { URL } from "node:url";
import postcss from "postcss";
import ts from "typescript";
import { verifyMobileBrand } from "./mobile-brand.mjs";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const requireMobile = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
const mobileConfig = requireMobile("./tailwind.config.js");
const native = mobileConfig.theme.extend;
const resolved = requireMobile("tailwindcss/resolveConfig")(mobileConfig).theme;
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
for (const attribute of ["viewBox", "transform"]) {
  const pattern = new RegExp(attribute + '="([^"]+)"');
  expect("Logo " + attribute, mobileShell.match(pattern)?.[1], logo.match(pattern)?.[1]);
}

const logoFill = logo.match(/<g\s+[^>]*?fill="(#[\da-f]+)"/i)?.[1];
const nativeFill = mobileShell.match(/<G\s+[^>]*?fill=\{semanticColors\.(\w+)\}/)?.[1];
expect(
  "Logo fill",
  semantic[nativeFill],
  logoFill
    ?.toUpperCase()
    .replace(/^#(...)$/, (_, rgb) => "#" + [...rgb].map((x) => x + x).join("")),
);

// Read the literal tab definitions without executing either app. Resolve local
// aliases so CalendarDays on web can match Calendar from iconoir-react-native.
function navigation(source, moduleName) {
  const file = ts.createSourceFile("shell.tsx", source, ts.ScriptTarget.Latest);
  const icons = new Map();
  const lists = new Map();
  for (const node of file.statements) {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === moduleName) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const binding of bindings.elements)
          icons.set(binding.name.text, (binding.propertyName ?? binding.name).text);
      }
    }
    if (!ts.isVariableStatement(node)) continue;
    for (const declaration of node.declarationList.declarations) {
      const value = declaration.initializer;
      if (!value) continue;
      const array = ts.isAsExpression(value) ? value.expression : value;
      if (ts.isArrayLiteralExpression(array)) lists.set(declaration.name.text, array.elements);
    }
  }
  return { icons, lists };
}
const web = navigation(webShell, "iconoir-react");
const mobile = navigation(mobileShell, "iconoir-react-native");
const webRows = (name) =>
  (web.lists.get(name) ?? []).map((row) =>
    Object.fromEntries(
      (row.properties ?? [])
        .filter(ts.isPropertyAssignment)
        .map(({ name, initializer }) => [name.text, initializer.text]),
    ),
  );
const english = new Map(webRows("desktopNavigation").map((row) => [row.href, row.label]));
const tabs = webRows("mobileNavigation");
const nativeTabs = mobile.lists.get("tabs") ?? [];
if (!tabs.length) problems.push("Missing mobile navigation on web");
expect("Number of mobile tabs", nativeTabs.length, tabs.length);
tabs.forEach(({ href, icon, label }, index) => {
  const [url, nativeIcon, th, en] = nativeTabs[index]?.elements ?? [];
  const tab = "Tab " + (index + 1) + " (" + href + ") ";
  expect(tab + "route", url?.text, href);
  expect(tab + "icon", mobile.icons.get(nativeIcon?.text), web.icons.get(icon));
  expect(tab + "Thai label", th?.text, label);
  expect(tab + "English label", en?.text, english.get(href));
});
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
for (const [role, cssName] of Object.entries(roles)) {
  const value = vars.get(cssName)?.toUpperCase();
  expect("Web utility " + cssName, vars.get("color-" + cssName), "var(--" + cssName + ")");
  expect(role, semantic[role], value);
  expect("NativeWind " + role, resolved.colors[role === "muted" ? "muted" : cssName], value);
}

// Inspect the actual surfaces. Correct tokens alone cannot detect a different
// background selected by a screen, or an override on a transparent child.
function surface(classes, prefix = "bg-") {
  const matches = classes?.split(/\s+/).filter((token) => token.startsWith(prefix));
  if (!matches?.length) return undefined;
  if (matches.length !== 1) {
    problems.push("Conflicting backgrounds: " + matches.join(" "));
    return undefined;
  }
  return matches[0].slice(prefix.length);
}
function webSurface(classes) {
  // Native navigation is opaque. Compare the base color under the web blur.
  return surface(classes)
    ?.match(/^\[(#[0-9a-f]{6})\](?:\/95)?$/i)?.[1]
    .toUpperCase();
}
let shellBackground;
css.walkRules(".goal-score-shell", (rule) =>
  rule.walkDecls(/^background(-color)?$/, ({ value }) => {
    shellBackground = value;
  }),
);
expect("Web score shell background", shellBackground, "var(--background)");
if (!/className="[^"]*\bgoal-score-shell\b/.test(webShell))
  problems.push("Web score shell is missing");
const header = webSurface(webShell.match(/<header\s+className="([^"]+)"/)?.[1]);
const bottom = webSurface(
  webShell.match(/<nav\b[^>]*\bclassName="([^"]+)"\s*>\s*\{mobileNavigation\.map\(/)?.[1],
);
const webFixtures = read("apps/web/src/app/fixtures/fixtures-browser.tsx");
const heading = webSurface(webFixtures.match(/<h2\s+className="([^"]+)"/)?.[1]);
for (const [role, color] of [
  ["navigation", header],
  ["league", heading],
]) {
  expect(role, semantic[role], color);
  expect("NativeWind " + role, resolved.colors[role], color);
}
expect("Web bottom navigation", bottom, header);
const frame = mobileShell.match(/<SafeAreaView\s+className="([^"]+)"/)?.[1];
expect("Mobile safe area", surface(frame), "navigation");
const views = [
  ...mobileShell.matchAll(/<View\s+className="([^"]+)"\s*>\s*(<Link|\{children\}|\{tabs\.map)/g),
];
for (const [marker, role] of [
  ["<Link", "header"],
  ["{tabs.map", "bottom navigation"],
  ["{children}", "content"],
]) {
  const classes = views.find((match) => match[2] === marker)?.[1];
  // Header and bottom navigation inherit the safe area's background.
  const fill = classes && (surface(classes) ?? surface(frame));
  expect("Mobile " + role, fill, role === "content" ? "background" : "navigation");
}
const mobileFixtures = read("apps/mobile/components/fixture-list.tsx");
const nativeHeading = mobileFixtures.match(
  /<Pressable\s+accessibilityLabel=\{league\}\s+className="([^"]+)"/,
)?.[1];
expect("Mobile league heading", surface(nativeHeading), "league");
const nativeRow = mobileFixtures.match(
  /href=\{matchHref\([^>]+>\s*<Pressable\s+className="([^"]+)"/,
)?.[1];
const webRow = read("apps/web/src/components/football/fixture-calendar-row.tsx").match(
  /<Link\b[^>]*?className=\{cn\(\s*"([^"]+)"/,
)?.[1];
expect("Fixture row", surface(nativeRow), surface(webRow));
expect("Pressed fixture row", surface(nativeRow, "active:bg-"), surface(webRow, "hover:bg-"));
// Compare the colors actually selected by the navigation, not just the palette.
function colorClass(classes, role) {
  const item = classes?.split(/\s+/).find((value) => value.startsWith(role + "-"));
  return item?.slice(role.length + 1).replace(/^muted-foreground$/, "muted");
}
// The native Community test checks the same roles on the rendered switches.
const webSwitch = read("apps/web/src/components/ui/switch.tsx");
const switchTrack = webSwitch.match(/<SwitchPrimitive\.Root\s+className=\{cn\(\s*"([^"]+)"/)?.[1];
const switchThumb = webSwitch.match(/<SwitchPrimitive\.Thumb\s+className="([^"]+)"/)?.[1];
expect("Inactive switch track", colorClass(switchTrack, "bg"), "surface-elevated");
expect("Active switch track", colorClass(switchTrack, "data-[state=checked]:bg"), "primary");
expect("Switch thumb", colorClass(switchThumb, "bg"), "white");

function activeColors(source) {
  const file = ts.createSourceFile("shell.tsx", source, ts.ScriptTarget.Latest);
  const colors = new Map();
  function visit(node) {
    if (ts.isConditionalExpression(node)) {
      const { condition, whenTrue, whenFalse } = node;
      const section =
        ts.isBinaryExpression(condition) && ts.isStringLiteral(condition.right)
          ? condition.right.text.replace(/^\//, "")
          : ["selected", "item.section === active"].includes(condition.getText(file))
            ? "tabs"
            : null;
      if (section) {
        const token = (expr) => {
          if (
            ts.isPropertyAccessExpression(expr) &&
            expr.expression.getText(file) === "semanticColors"
          )
            return expr.name.text;
          if (ts.isStringLiteral(expr)) return colorClass(expr.text, "text");
        };
        if (ts.isStringLiteral(whenTrue) && ts.isStringLiteral(whenFalse)) {
          for (const role of ["bg", "border"]) {
            if (colorClass(whenTrue.text, role) || colorClass(whenFalse.text, role))
              colors.set(section + " " + role, [
                colorClass(whenTrue.text, role),
                colorClass(whenFalse.text, role),
              ]);
          }
        }
        const active = token(whenTrue);
        if (active) {
          const kind = ts.isPropertyAccessExpression(whenTrue) ? "icon" : "label";
          colors.set(section + " " + kind, [active, token(whenFalse)]);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return colors;
}
const webNav = activeColors(webShell);
const nativeNav = activeColors(mobileShell);
for (const section of ["account", "explore", "tabs"]) {
  const expected = webNav.get(section + " label");
  expect(section + " active icon", nativeNav.get(section + " icon")?.[0], expected?.[0]);
}
for (const kind of ["icon", "label"]) {
  const actual = nativeNav.get("tabs " + kind);
  const expected = webNav.get("tabs label");
  expect("Inactive tab " + kind, actual?.[1], expected?.[1]);
  if (kind === "label") expect("Active tab label", actual?.[0], expected?.[0]);
}
// Inactive header icons inherit their color from the web Button variant.
const buttonSource = read("apps/web/src/components/ui/button.tsx");
const variants = new Map(
  [...buttonSource.matchAll(/^\s+(\w+):\s*"([^"]+)"/gm)].map(([, name, classes]) => [
    name,
    classes,
  ]),
);
// Check the selected AI actions as well as the compiled palette. Read JSX so
// callback arrows and formatting changes don't terminate an opening tag.
function actionProps(path, tag, attribute, value) {
  const file = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest);
  function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === tag) {
      const attrs = (element) =>
        Object.fromEntries(
          element.openingElement.attributes.properties
            .filter(ts.isJsxAttribute)
            .map((prop) => [
              prop.name.getText(file),
              prop.initializer?.text ?? prop.initializer?.expression?.getText(file),
            ]),
        );
      const props = attrs(node);
      if (props[attribute] === value) {
        const label = node.children.find(
          (child) =>
            ts.isJsxElement(child) && child.openingElement.tagName.getText(file) === "Text",
        );
        return { ...props, label: label && attrs(label).className };
      }
    }
    return ts.forEachChild(node, visit);
  }
  const action = visit(file);
  if (!action) problems.push("Missing AI action in " + path);
  return action ?? {};
}

for (const [name, webPath, attr, value, nativePath, handler] of [
  ["AI Compare", "compare/ai-compare-panel", "type", "submit", "app/compare", "submit"],
  [
    "Match AI",
    "match/[fixtureId]/match-workspace",
    "onClick",
    "onRequest",
    "components/match/ai-match-panel",
    "() => void request()",
  ],
]) {
  const button = actionProps("apps/web/src/app/" + webPath + ".tsx", "Button", attr, value);
  const press = actionProps("apps/mobile/" + nativePath + ".tsx", "Pressable", "onPress", handler);
  const style = variants.get(button.variant ?? "default");
  expect(
    name + " background",
    surface(press.className),
    surface(button.className) ?? surface(style),
  );
  const textColor = (classes) =>
    surface(
      classes
        ?.split(/\s+/)
        .filter((token) => !/^text-(xs|sm|base|lg|\d*xl)$/.test(token))
        .join(" "),
      "text-",
    );
  expect(name + " label", textColor(press.label), textColor(button.className) ?? textColor(style));
}
const buttons = new Map(
  [...webShell.matchAll(/<Button\s+([^>]+)>\s*<Link\s+href=(?:\{menuHref\()?"\/(\w+)"/g)].map(
    ([, attrs, route]) => [route, attrs],
  ),
);
for (const route of ["account", "explore"]) {
  const variant = buttons.get(route)?.match(/variant="(\w+)"/)?.[1];
  const style = variants.get(variant);
  expect(
    "Inactive " + route + " icon",
    nativeNav.get(route + " icon")?.[1],
    colorClass(style, "text"),
  );
  if (route === "account") {
    const account = buttons
      .get(route)
      ?.match(/className=\{active === "account"\s*\?\s*"([^"]+)"/)?.[1];
    for (const role of ["bg", "border"]) {
      const colors = nativeNav.get("account " + role);
      expect("Inactive account " + role, colors?.[1], colorClass(style, role));
      expect(
        "Active account " + role,
        colors?.[0],
        colorClass(account, role) ?? colorClass(style, role),
      );
    }
  }
}
const live = buttons
  .get("live")
  ?.match(/variant=\{active === "live"\s*\?\s*"(\w+)"\s*:\s*"(\w+)"\}/);
for (const [index, state] of ["Active", "Inactive"].entries()) {
  const style = variants.get(live?.[index + 1]);
  expect(state + " LIVE background", nativeNav.get("live bg")?.[index], colorClass(style, "bg"));
  expect(state + " LIVE text", nativeNav.get("live label")?.[index], colorClass(style, "text"));
}
const rootLayout = read("apps/mobile/app/_layout.tsx");
const importsStyles = ts
  .createSourceFile("_layout.tsx", rootLayout, ts.ScriptTarget.Latest)
  .statements.some(
    (node) => ts.isImportDeclaration(node) && node.moduleSpecifier.text === "../global.css",
  );
if (!importsStyles) problems.push("Expo root layout must import ../global.css");
expect(
  "Expo screen background",
  rootLayout.match(/contentStyle:\s*\{\s*backgroundColor:\s*semanticColors\.(\w+)/)?.[1],
  "background",
);
const dark = luminance(semantic.background) < luminance(semantic.foreground);
expect("Expo appearance", expo.userInterfaceStyle, dark ? "dark" : "light");
const installed = requireMobile("./package.json").dependencies;
if (!installed["expo-system-ui"])
  problems.push("Android needs expo-system-ui to apply userInterfaceStyle");
expect("Status bar", rootLayout.match(/<StatusBar\s+style="(\w+)"/)?.[1], dark ? "light" : "dark");
const layout = rootLayout.match(/useFonts\(\{([^}]+)\}/)?.[1] ?? "";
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
// Large headings need native metrics for Thai marks and English capitals on iOS.
const defaultSizes = requireMobile("tailwindcss/defaultTheme").fontSize;
const headings = ["2xl", "3xl", "4xl", "5xl"];
for (const size of headings) {
  if (resolved.fontSize[size] !== defaultSizes[size][0])
    problems.push("Let native fonts determine line height for text-" + size);
}
// Compile with each platform's preset and content globs. The resolved config
// alone cannot tell us whether a class is emitted or overridden in global.css.
const tailwindBin = requireMobile("tailwindcss/package.json").bin.tailwindcss;
const tailwind = requireMobile.resolve("tailwindcss/" + tailwindBin);
for (const platform of ["ios", "android"]) {
  const output = execFileSync(process.execPath, [tailwind, "-i", "global.css"], {
    cwd: new URL("../apps/mobile/", import.meta.url),
    env: { ...process.env, NATIVEWIND_OS: platform },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const styles = new Map();
  postcss.parse(output).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const style = styles.get(selector) ?? new Map();
      rule.walkDecls(({ prop, value }) => {
        style.set(prop, value);
      });
      styles.set(selector, style);
    }
  });
  function check(selector, property, value) {
    expect(platform + " " + selector + " " + property, styles.get(selector)?.get(property), value);
  }
  for (const name of ["background", "navigation", "league", "surface", "primary"]) {
    check(".bg-" + name, "background-color", semantic[name]);
  }
  check(".active\\:bg-surface-elevated:active", "background-color", semantic.surfaceElevated);
  check(".border-border", "border-color", semantic.border);
  check(".border-destructive", "border-color", semantic.danger);
  for (const name of [
    "foreground",
    "muted",
    "primary",
    "accent",
    "primary-foreground",
    "destructive",
  ]) {
    check(".text-" + name, "color", resolved.colors[name]);
  }
  for (const [name, [font]] of Object.entries(native.fontFamily)) {
    check(".font-" + name, "font-family", font);
  }
  for (const size of headings) {
    const selector = ".text-" + size;
    check(selector, "font-size", defaultSizes[size][0]);
    if (styles.get(selector)?.has("line-height"))
      problems.push(platform + " " + selector + " must use native line height");
  }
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
expect(
  "Themed Android icon",
  expo.android.adaptiveIcon.monochromeImage,
  expo.android.adaptiveIcon.foregroundImage,
);
expect("Splash logo scaling", plugin("expo-splash-screen")?.resizeMode, "contain");
expect("Notifications", plugin("expo-notifications")?.color, semantic.primary);
problems.push(...(await verifyMobileBrand(expo)));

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
  ["danger", "surface"],
  ["danger", "surfaceElevated"],
  ["danger", "navigation"],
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
    const source = read(root + file);
    if (
      /#[a-f0-9]{3,8}\b|\b(?:text|bg|border)-(?:black|white|[a-z]+-\d{2,3})\b|\brounded-\[\d+px\]/i.test(
        source,
      )
    )
      problems.push("Use theme tokens in " + root + file);
    if (/\btext-[2-5]xl\b[^"'`\n]*\bleading-|\bleading-[^"'`\n]*\btext-[2-5]xl\b/.test(source))
      problems.push("Avoid overriding native heading line height in " + root + file);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    "Mobile theme matches the web score shell. Compiled iOS and Android styles, logo, app icons, splash, navigation, fixture rows, AI actions, fonts, contrast, radii and Expo colors passed.",
  );
