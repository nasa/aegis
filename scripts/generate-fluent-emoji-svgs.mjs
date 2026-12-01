/**
 * Writes one SVG file per Microsoft Fluent Emoji (Color style) into src/assets/emoji/, named by
 * the emoji's hex code points (for example `1f680.svg`, `1f44d-1f3fb.svg`).
 *
 * The Color set (`@iconify-json/fluent-emoji`) has no code point map, so the map from the Flat
 * set (`@iconify-json/fluent-emoji-flat`), which uses the same icon names, is used instead. Its
 * keys omit every `fe0f`; the app's Fluent emoji SVG lookup retries without `fe0f`, so they still match
 * emoji-mart's stored values.
 *
 * Run with `npm run emoji:generate-fluent-svgs` after upgrading either package. Existing SVG files in the
 * output folder are deleted first so removed emojis do not linger.
 */

import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getIconData, iconToHTML, iconToSVG } from "@iconify/utils";

const require = createRequire(import.meta.url);
const fluentColorIconSet = require("@iconify-json/fluent-emoji/icons.json");
const iconNamesByCodePoints = require("@iconify-json/fluent-emoji-flat/chars.json");

const outputDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/assets/emoji"
);

await mkdir(outputDirectory, { recursive: true });
const staleSvgFileNames = (await readdir(outputDirectory)).filter((fileName) =>
  fileName.endsWith(".svg")
);
await Promise.all(staleSvgFileNames.map((fileName) => rm(path.join(outputDirectory, fileName))));

const iconNamesMissingFromColorSet = [];
let writtenFileCount = 0;
let writtenByteCount = 0;
for (const [codePoints, iconName] of Object.entries(iconNamesByCodePoints)) {
  const iconData = getIconData(fluentColorIconSet, iconName);
  if (!iconData) {
    iconNamesMissingFromColorSet.push(iconName);
    continue;
  }
  const renderedIcon = iconToSVG(iconData);
  const svgText = iconToHTML(renderedIcon.body, {
    ...renderedIcon.attributes,
    width: String(iconData.width),
    height: String(iconData.height),
  });
  await writeFile(path.join(outputDirectory, `${codePoints}.svg`), svgText);
  writtenFileCount++;
  writtenByteCount += Buffer.byteLength(svgText);
}

console.log(
  `Removed ${staleSvgFileNames.length} old SVG files. Wrote ${writtenFileCount} SVG files ` +
    `(${(writtenByteCount / 2 ** 20).toFixed(1)} MB) to ${outputDirectory}.`
);
if (iconNamesMissingFromColorSet.length > 0) {
  console.warn(
    `Skipped ${iconNamesMissingFromColorSet.length} icons missing from the Color set: ` +
      iconNamesMissingFromColorSet.join(", ")
  );
}
