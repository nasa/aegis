/**
 * Serves Microsoft Fluent Emoji (Color style) SVGs straight from the `@iconify-json/fluent-emoji`
 * package, so the SVGs are never committed. See `README.md` in this folder.
 *
 * - `virtual:fluent-emoji-svgs` exports the SVG base URL and the code points that have an SVG.
 * - Build: every SVG is written to `assets/fluent-emoji-<content hash>/<code points>.svg`, with
 *   this folder's `LICENSE`.
 * - Dev server and Vitest: a middleware answers `<base>__fluent-emoji/<code points>.svg` from
 *   memory.
 */

import { createHash } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getIconData, iconToHTML, iconToSVG } from "@iconify/utils";
import type { Plugin } from "vite";

const VIRTUAL_MODULE_ID = "virtual:fluent-emoji-svgs";
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`;
const DEV_URL_SEGMENT = "__fluent-emoji/";

const require = createRequire(import.meta.url);
const licensePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "LICENSE");

let svgsByCodePoints: Map<string, string> | undefined;

/**
 * Render every Fluent emoji SVG, keyed by lowercase hex code points joined by `-` without `fe0f`.
 *
 * The Color set has no code point map, so the map from the Flat set, which uses the same icon
 * names, is used instead. Rendered once per process (about 150 ms) and shared by every Vite
 * instance in it.
 */
function getSvgsByCodePoints(): Map<string, string> {
  if (svgsByCodePoints) return svgsByCodePoints;
  const colorIconSet: Parameters<
    typeof getIconData
  >[0] = require("@iconify-json/fluent-emoji/icons.json");
  const iconNamesByCodePoints: Record<
    string,
    string
  > = require("@iconify-json/fluent-emoji-flat/chars.json");
  svgsByCodePoints = new Map();
  for (const [codePoints, iconName] of Object.entries(iconNamesByCodePoints)) {
    const iconData = getIconData(colorIconSet, iconName);
    if (!iconData) continue;
    const renderedIcon = iconToSVG(iconData);
    const svgText = iconToHTML(renderedIcon.body, {
      ...renderedIcon.attributes,
      width: String(iconData.width),
      height: String(iconData.height),
    });
    svgsByCodePoints.set(codePoints.toLowerCase(), svgText);
  }
  return svgsByCodePoints;
}

/** Short hash of every SVG, so a package upgrade changes every URL and busts browser caches. */
function hashSvgs(svgs: Map<string, string>): string {
  const hash = createHash("sha256");
  for (const [codePoints, svgText] of svgs) hash.update(`${codePoints}\0${svgText}\0`);
  return hash.digest("hex").slice(0, 10);
}

export function fluentEmojiPlugin(): Plugin {
  let isBuild = false;
  let base = "/";
  let buildAssetsDirectory = "assets";
  let svgBaseUrl: string | undefined;

  return {
    name: "aegis-fluent-emoji",
    configResolved(config) {
      isBuild = config.command === "build";
      base = config.base;
      buildAssetsDirectory = config.build.assetsDir;
    },
    configureServer(server) {
      server.middlewares.use(`${base}${DEV_URL_SEGMENT}`, (request, response) => {
        const fileName = decodeURIComponent((request.url ?? "").split("?")[0].replace(/^\//, ""));
        const svgText = fileName.endsWith(".svg")
          ? getSvgsByCodePoints().get(fileName.slice(0, -".svg".length))
          : undefined;
        if (!svgText) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader("Content-Type", "image/svg+xml");
        response.setHeader("Cache-Control", "no-cache");
        response.end(svgText);
      });
    },
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) return RESOLVED_VIRTUAL_MODULE_ID;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_MODULE_ID) return;
      const svgs = getSvgsByCodePoints();
      svgBaseUrl = isBuild
        ? `${base}${buildAssetsDirectory}/fluent-emoji-${hashSvgs(svgs)}/`
        : `${base}${DEV_URL_SEGMENT}`;
      return [
        `export const fluentEmojiSvgBaseUrl = ${JSON.stringify(svgBaseUrl)};`,
        `export const fluentEmojiSvgCodePoints = ${JSON.stringify([...svgs.keys()].join(" "))};`,
      ].join("\n");
    },
    async writeBundle(outputOptions) {
      // Only when the app imported the index, so the URLs it holds match these files. Written
      // directly instead of emitted: faster, and keeps 3,000+ files out of the build log and
      // manifest.
      if (!svgBaseUrl || !outputOptions.dir) return;
      const outputDirectory = path.join(outputOptions.dir, svgBaseUrl.slice(base.length));
      await mkdir(outputDirectory, { recursive: true });
      await Promise.all([
        ...[...getSvgsByCodePoints()].map(([codePoints, svgText]) =>
          writeFile(path.join(outputDirectory, `${codePoints}.svg`), svgText)
        ),
        copyFile(licensePath, path.join(outputDirectory, "LICENSE")),
      ]);
    },
  };
}
