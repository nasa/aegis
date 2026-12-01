import { decodeEmoji } from "utils/formatting";

/**
 * Microsoft Fluent emoji SVGs (Color style): one generated SVG per emoji, named by its hex code
 * points with every `fe0f` removed (for example `1f602.svg`, `2764.svg`, `1f9d1-200d-1f680.svg`,
 * `1f44d-1f3fb.svg`). Vite lists the folder at build time, so an emoji without a file is known
 * without a request and renders with the system emoji font instead. `no-inline` keeps every SVG
 * a separate cacheable file instead of a data URL in the bundle.
 */
const fluentEmojiSvgUrlsByModulePath = import.meta.glob<string>("../assets/emoji/*.svg", {
  query: "?no-inline",
  import: "default",
  eager: true,
});

const UNIFIED_HEX_PATTERN = /^[0-9a-f]+(-[0-9a-f]+)*$/i;
const VARIATION_SELECTOR_16 = "fe0f";

/** Image-backed emoji shared by the picker previews and map markers. */
export function getCustomEmoji(iconValue: string): { src: string; alt: string } | undefined {
  switch (iconValue) {
    case "station":
      return { src: "/images/station.svg", alt: "Station" };
    case "landerIcon":
      return { src: "/images/lander.svg", alt: "Lander" };
    case "astronaut":
      return { src: "/images/astronaut_outline.svg", alt: "Astronaut" };
    default:
      return undefined;
  }
}

/**
 * Convert an icon value to a lowercase emoji-mart "unified" string. Hex values are lowercased;
 * a literal emoji character (e.g. "🚀") is converted to its code points.
 */
export function emojiToUnified(iconValue: string): string {
  if (!iconValue) return "";
  if (UNIFIED_HEX_PATTERN.test(iconValue)) return iconValue.toLowerCase();
  return Array.from(iconValue)
    .map((character) => character.codePointAt(0)!.toString(16))
    .join("-");
}

function removeVariationSelectors(unified: string): string {
  return unified
    .split("-")
    .filter((codePoint) => codePoint !== VARIATION_SELECTOR_16)
    .join("-");
}

/**
 * Index Fluent emoji SVG URLs by lowercase file name (without `.svg`). Each file is also indexed under its
 * name without `fe0f`, because icon values saved by older emoji-mart versions may add or omit
 * `fe0f`. An exact file name always wins over a `fe0f`-free alias.
 */
export function buildFluentEmojiSvgIndex(
  svgUrlsByModulePath: Record<string, string>
): Map<string, string> {
  const svgUrlsByUnified = new Map<string, string>();
  for (const [modulePath, svgUrl] of Object.entries(svgUrlsByModulePath)) {
    const fileName = modulePath.slice(modulePath.lastIndexOf("/") + 1).replace(/\.svg$/i, "");
    svgUrlsByUnified.set(fileName.toLowerCase(), svgUrl);
  }
  for (const [unified, svgUrl] of [...svgUrlsByUnified]) {
    const unifiedWithoutVariationSelectors = removeVariationSelectors(unified);
    if (!svgUrlsByUnified.has(unifiedWithoutVariationSelectors)) {
      svgUrlsByUnified.set(unifiedWithoutVariationSelectors, svgUrl);
    }
  }
  return svgUrlsByUnified;
}

/** Find the Fluent emoji SVG URL for an icon value, ignoring case and `fe0f` differences. */
export function findFluentEmojiSvgUrl(
  iconValue: string,
  svgUrlsByUnified: Map<string, string>
): string | undefined {
  const unified = emojiToUnified(iconValue);
  if (!unified) return undefined;
  return svgUrlsByUnified.get(unified) ?? svgUrlsByUnified.get(removeVariationSelectors(unified));
}

const fluentEmojiSvgIndex = buildFluentEmojiSvgIndex(fluentEmojiSvgUrlsByModulePath);

/**
 * The Fluent emoji SVG for a Unicode emoji icon value, or `undefined` when no SVG exists for it (the
 * caller then renders the emoji as text with the system font). `alt` is the emoji character.
 */
export function getFluentEmojiSvg(iconValue: string): { src: string; alt: string } | undefined {
  const svgUrl = findFluentEmojiSvgUrl(iconValue, fluentEmojiSvgIndex);
  if (!svgUrl) return undefined;
  return { src: svgUrl, alt: decodeEmoji(emojiToUnified(iconValue)) };
}
