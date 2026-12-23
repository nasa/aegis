import type { EmojiMartData } from "@emoji-mart/data";
import { fluentEmojiSvgBaseUrl, fluentEmojiSvgCodePoints } from "virtual:fluent-emoji-svgs";
import { decodeEmoji } from "utils/formatting";
import { clientLogger } from "utils/logging/clientLogger";

/** emoji-mart code points are 4-6 hex digits (`00a9`, `1f600`), joined by `-` in sequences. */
const UNIFIED_HEX_PATTERN = /^[0-9a-f]{4,6}(-[0-9a-f]{4,6})*$/i;
const VARIATION_SELECTOR_16 = "fe0f";
const SKIN_TONE_CODE_POINTS = new Set(["1f3fb", "1f3fc", "1f3fd", "1f3fe", "1f3ff"]);

/**
 * ❔ White question mark, the AEGIS "pick an icon" icon. Shown when an entity has no icon and in
 * place of any icon value without a Fluent emoji SVG.
 */
export const PICK_AN_ICON = "2754";

const warnedUnsupportedIcons = new Set<string>();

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
 * Whether an icon value is a hex "unified" string (e.g. "1f680", "1f9d1-200d-1f680") rather than
 * a literal emoji character. Every emoji renderer uses this one rule.
 */
export function isUnifiedHex(iconValue: string): boolean {
  return UNIFIED_HEX_PATTERN.test(iconValue);
}

/**
 * Convert an icon value to a lowercase emoji-mart "unified" string. Hex values are lowercased;
 * a literal emoji character (e.g. "🚀") is converted to its code points.
 */
export function emojiToUnified(iconValue: string): string {
  if (!iconValue) return "";
  if (isUnifiedHex(iconValue)) return iconValue.toLowerCase();
  return Array.from(iconValue)
    .map((character) => character.codePointAt(0)!.toString(16))
    .join("-");
}

/** Remove skin tone modifiers from a unified string (`1f44d-1f3fb` becomes `1f44d`). */
export function removeSkinTones(unified: string): string {
  return unified
    .split("-")
    .filter((codePoint) => !SKIN_TONE_CODE_POINTS.has(codePoint.toLowerCase()))
    .join("-");
}

function removeVariationSelectors(unified: string): string {
  return unified
    .split("-")
    .filter((codePoint) => codePoint !== VARIATION_SELECTOR_16)
    .join("-");
}

/**
 * Index Fluent emoji SVG URLs by code points. `codePoints` is the space-separated list from
 * `virtual:fluent-emoji-svgs` (lowercase hex, joined by `-`, without `fe0f`).
 */
export function buildFluentEmojiSvgIndex(baseUrl: string, codePoints: string): Map<string, string> {
  const svgUrlsByUnified = new Map<string, string>();
  for (const unified of codePoints.split(" ")) {
    if (unified) svgUrlsByUnified.set(unified.toLowerCase(), `${baseUrl}${unified}.svg`);
  }
  return svgUrlsByUnified;
}

/**
 * Find the Fluent emoji SVG URL for an icon value, ignoring case. Index keys have no `fe0f`, but
 * emoji-mart values can include it (`2764-fe0f`), so a miss retries without `fe0f`.
 */
export function findFluentEmojiSvgUrl(
  iconValue: string,
  svgUrlsByUnified: Map<string, string>
): string | undefined {
  const unified = emojiToUnified(iconValue);
  if (!unified) return undefined;
  return svgUrlsByUnified.get(unified) ?? svgUrlsByUnified.get(removeVariationSelectors(unified));
}

/**
 * Microsoft Fluent emoji SVGs (Color style), generated from `@iconify-json/fluent-emoji` by the
 * `aegis-fluent-emoji` Vite plugin. The index ships in the bundle, so an emoji without an SVG is
 * known without a request and renders with the system emoji font instead.
 */
const fluentEmojiSvgIndex = buildFluentEmojiSvgIndex(
  fluentEmojiSvgBaseUrl,
  fluentEmojiSvgCodePoints
);

/**
 * The Fluent emoji SVG for a Unicode emoji icon value, or `undefined` when no SVG exists for it (the
 * caller then renders the emoji as text with the system font). `alt` is the emoji character.
 */
export function getFluentEmojiSvg(iconValue: string): { src: string; alt: string } | undefined {
  const svgUrl = findFluentEmojiSvgUrl(iconValue, fluentEmojiSvgIndex);
  if (!svgUrl) return undefined;
  return { src: svgUrl, alt: decodeEmoji(emojiToUnified(iconValue)) };
}

/**
 * Log, once per value, that an icon value has no Fluent emoji SVG and is shown as `PICK_AN_ICON`.
 */
export function warnUnsupportedIcon(iconValue: string): void {
  if (warnedUnsupportedIcons.has(iconValue)) return;
  warnedUnsupportedIcons.add(iconValue);
  clientLogger.warning({
    logId: "emojis:warnUnsupportedIcon:iconWithoutFluentEmojiSvgShownAsPickAnIcon",
    logValue: `Icon value "${iconValue}" has no Fluent emoji SVG; showing the pick-an-icon icon instead`,
  });
}

/**
 * The emoji-mart ids of emojis without a Fluent emoji SVG for their default skin, so the picker
 * can hide them (`exceptEmojis`).
 */
export function getEmojiMartIdsWithoutFluentEmojiSvg(data: EmojiMartData): string[] {
  return Object.values(data.emojis)
    .filter((emoji) => !findFluentEmojiSvgUrl(emoji.skins[0]?.unified ?? "", fluentEmojiSvgIndex))
    .map((emoji) => emoji.id);
}
