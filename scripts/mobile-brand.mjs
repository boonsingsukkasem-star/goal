import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import sharp from "sharp";

const root = new URL("../apps/mobile/", import.meta.url);
const source = await readFile(
  new URL("../apps/web/public/brand/goal-logo.svg", import.meta.url),
  "utf8",
);
const { semantic } = JSON.parse(
  await readFile(new URL("../packages/design-tokens/src/tokens.json", import.meta.url), "utf8"),
);
const assets = [
  { name: "icon", size: 1024, width: 856, opaque: true },
  // Android crops the foreground with a device-specific mask.
  { name: "adaptive", size: 1024, width: 604 },
  { name: "splash", size: 768, width: 690 },
  // The status bar only has space for the first letter at 24dp.
  { name: "notification", size: 96, width: 68, glyph: true },
];

function render({ size, width, opaque, glyph }) {
  const viewBox = glyph ? "0 0 58 72" : "0 0 206 72";
  const group = source.match(/<g\b[^>]*>/)?.[0];
  const paths = source.match(/<path\b[^>]*\/>/g);
  if (!group || paths?.length !== 4 || !source.includes('viewBox="0 0 206 72"'))
    throw new Error("Check the GOAL wordmark geometry before exporting native assets");
  const height = Math.round((width * 72) / (glyph ? 58 : 206));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <svg x="${(size - width) / 2}" y="${(size - height) / 2}" width="${width}" height="${height}" viewBox="${viewBox}">
      ${group}${glyph ? paths[0] : paths.join("")}</g>
    </svg>
  </svg>`;
  const image = sharp(Buffer.from(svg));
  return opaque ? image.flatten({ background: semantic.background }) : image;
}

const file = (asset) => "./assets/brand/" + asset.name + ".png";
export async function verifyMobileBrand(expo) {
  const plugin = (name) => expo.plugins.find((entry) => entry[0] === name)?.[1];
  const adaptive = expo.android.adaptiveIcon;
  const paths = {
    icon: expo.icon,
    adaptive: adaptive.foregroundImage,
    splash: plugin("expo-splash-screen")?.image,
    notification: plugin("expo-notifications")?.icon,
  };
  const problems = [];
  for (const asset of assets) {
    const expected = file(asset);
    if (paths[asset.name] !== expected) problems.push("Expo must use " + expected);
    try {
      const png = await readFile(new URL(expected, root));
      const image = sharp(png);
      const meta = await image.metadata();
      if (
        meta.format !== "png" ||
        meta.width !== asset.size ||
        meta.height !== asset.size ||
        meta.hasAlpha !== !asset.opaque
      )
        throw new Error("wrong dimensions or alpha channel");
      // Compare decoded pixels, allowing small rasterizer differences across OSes.
      const actual = await image.raw().toBuffer();
      const reference = await render(asset).raw().toBuffer();
      let delta = 0;
      for (let i = 0; i < reference.length; ++i) delta += Math.abs(actual[i] - reference[i]);
      if (actual.length !== reference.length || delta / reference.length > 0.25)
        throw new Error("image differs from the web brand");
    } catch (error) {
      problems.push(`${expected}: ${error.message}. Run pnpm mobile:assets`);
    }
  }
  return problems;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href &&
  process.argv.includes("--write")
) {
  await mkdir(new URL("./assets/brand/", root), { recursive: true });
  for (const asset of assets)
    await writeFile(new URL(file(asset), root), await render(asset).png().toBuffer());
}
