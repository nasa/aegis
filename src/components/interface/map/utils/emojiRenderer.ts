/**
 * Emoji Renderer — renders emoji characters to canvas ImageData for OL Icon styles.
 *
 * OL has no `divIcon` equivalent; markers are drawn on `<canvas>`. This utility
 * renders emoji text onto an offscreen canvas and returns it as an `HTMLCanvasElement`
 * suitable for `ol/style/Icon({ img })`.
 *
 * A canvas cache keyed by `${emoji}-${size}-${dpr}` avoids re-rendering the same
 * emoji. The backing store is sized at `devicePixelRatio` so glyphs stay crisp on
 * HiDPI displays and Windows display-scaling > 100%; drawing happens in logical
 * (CSS) px via `ctx.scale`, and callers size the OL `Icon` in logical px so it
 * composites 1:1 with the map's pixel-ratio-scaled canvas.
 *
 * Emojis with a Fluent emoji SVG (see `getFluentEmojiSvg`) draw the SVG with the same
 * shadow in place of the system font glyph once the SVG loads. Any other value draws
 * `PICK_AN_ICON` instead.
 */

import { getFluentEmojiSvg, isUnifiedHex, PICK_AN_ICON, warnUnsupportedIcon } from "utils/emojis";
import { decodeEmoji } from "utils/formatting";

const canvasCache = new Map<string, HTMLCanvasElement>();
const failedSvgCanvases = new WeakSet<HTMLCanvasElement>();
const fluentEmojiSvgLoadListeners = new Set<() => void>();
/** One load per SVG URL, shared by every marker size; resolves `null` on failure. */
const fluentEmojiSvgImageLoads = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * Render an emoji string (hex code or literal) to a square canvas.
 *
 * @param emoji  Emoji hex code (e.g. "1f4cd") or literal character
 * @param size   Logical (CSS px) side length; default 32. The returned canvas
 *               backing store is `size * devicePixelRatio` px.
 * @returns      An HTMLCanvasElement with the emoji drawn at center
 */
export function renderEmojiToCanvas(emoji: string, size = 32): HTMLCanvasElement {
  const dpr = window.devicePixelRatio || 1;
  const key = `${emoji}-${size}-${dpr}`;
  const cached = canvasCache.get(key);
  if (cached && !failedSvgCanvases.delete(cached)) return cached;

  // Reuse the canvas on retry so existing OpenLayers styles receive the recovered image.
  let shownEmoji = emoji;
  let fluentEmojiSvg = getFluentEmojiSvg(emoji);
  if (!fluentEmojiSvg) {
    warnUnsupportedIcon(emoji);
    shownEmoji = PICK_AN_ICON;
    fluentEmojiSvg = getFluentEmojiSvg(PICK_AN_ICON);
  }

  const canvas = cached ?? document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  if (!cached) {
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.scale(dpr, dpr);
    drawEmojiText(ctx, shownEmoji, size);
    canvasCache.set(key, canvas);
  }
  if (fluentEmojiSvg) {
    loadFluentEmojiSvgImage(fluentEmojiSvg.src).then((svgImage) => {
      if (svgImage) drawFluentEmojiSvg(ctx, svgImage, size);
      else failedSvgCanvases.add(canvas);
      notifyFluentEmojiSvgLoadListeners();
    });
  }

  return canvas;
}

/** Load a Fluent emoji SVG once; a failed load is forgotten so a later marker retries it. */
function loadFluentEmojiSvgImage(src: string): Promise<HTMLImageElement | null> {
  let load = fluentEmojiSvgImageLoads.get(src);
  if (!load) {
    load = new Promise((resolve) => {
      const svgImage = new Image();
      svgImage.onload = () => resolve(svgImage);
      svgImage.onerror = () => {
        fluentEmojiSvgImageLoads.delete(src);
        resolve(null);
      };
      svgImage.src = src;
    });
    fluentEmojiSvgImageLoads.set(src, load);
  }
  return load;
}

/**
 * Register a callback for when a Fluent emoji SVG finishes loading (or fails to load) into a
 * canvas returned by `renderEmojiToCanvas`, so the map can re-render. The listener set is
 * module-wide and never cleared, so callers must call the returned unsubscribe function when
 * they are done (as `MapProvider` does on unmount).
 */
export function subscribeToFluentEmojiSvgLoads(listener: () => void): () => void {
  fluentEmojiSvgLoadListeners.add(listener);
  return () => {
    fluentEmojiSvgLoadListeners.delete(listener);
  };
}

function notifyFluentEmojiSvgLoadListeners(): void {
  for (const listener of fluentEmojiSvgLoadListeners) listener();
}

/** Soft black shadow color and blur shared by the system font and Fluent emoji SVG drawing. */
function applyEmojiShadow(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
  ctx.shadowBlur = Math.max(2, size * 0.12);
}

function clearEmojiShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
}

/**
 * Draw a Fluent emoji SVG centered at the same size as the text glyph, with the same soft
 * shadow passes as `drawEmojiText`.
 */
function drawFluentEmojiSvg(
  ctx: CanvasRenderingContext2D,
  svgImage: HTMLImageElement,
  size: number
): void {
  const svgSize = size * 0.75;
  const offset = (size - svgSize) / 2;
  ctx.clearRect(0, 0, size, size);
  applyEmojiShadow(ctx, size);
  ctx.drawImage(svgImage, offset, offset, svgSize, svgSize);
  ctx.drawImage(svgImage, offset, offset, svgSize, svgSize);
  clearEmojiShadow(ctx);
  ctx.drawImage(svgImage, offset, offset, svgSize, svgSize);
}

/** Draw the emoji as text with the system emoji font. */
function drawEmojiText(ctx: CanvasRenderingContext2D, emoji: string, size: number): void {
  ctx.clearRect(0, 0, size, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.font = `${size * 0.75}px sans-serif`;

  // Convert hex code to emoji character if needed; a literal character passes through.
  const char = isUnifiedHex(emoji) ? decodeEmoji(emoji) : emoji;

  // Center on the glyph's actual ink box, not the font's em box. `textBaseline`
  // values align to font metrics (em middle / alphabetic baseline) that leave
  // the visible glyph sitting high in the canvas — noticeable once a marker has
  // a concentric ring around it. Measuring the ink box and drawing to its centre
  // keeps the glyph centred on the feature point for any emoji.
  const m = ctx.measureText(char);
  // `|| 0` guards against a glyph/font that returns undefined metrics — the
  // fallback (drawing at size/2) matches the pre-measurement behavior.
  const inkLeft = m.actualBoundingBoxLeft || 0;
  const inkRight = m.actualBoundingBoxRight || 0;
  const inkAscent = m.actualBoundingBoxAscent || 0;
  const inkDescent = m.actualBoundingBoxDescent || 0;
  const drawX = size / 2 - (inkRight - inkLeft) / 2;
  const drawY = size / 2 + (inkAscent - inkDescent) / 2;

  // Soft black shadow behind the emoji character.
  // Draw twice so the soft shadow builds up enough contrast on light terrain,
  // then a final pass with the shadow disabled keeps the glyph itself crisp.
  applyEmojiShadow(ctx, size);
  ctx.fillText(char, drawX, drawY);
  ctx.fillText(char, drawX, drawY);
  clearEmojiShadow(ctx);
  ctx.fillText(char, drawX, drawY);
}

/**
 * Render the lander SVG icon to a canvas.
 *
 * @param size  Logical (CSS px) side length. The returned canvas backing store
 *              is `size * devicePixelRatio` px so it stays crisp on HiDPI.
 * @returns     Promise resolving to the canvas (image loads async)
 */
export function renderLanderIconToCanvas(size: number): Promise<HTMLCanvasElement> {
  const dpr = window.devicePixelRatio || 1;
  const key = `lander-svg-${size}-${dpr}`;
  const cached = canvasCache.get(key);
  if (cached) return Promise.resolve(cached);

  const makeCanvas = (): [HTMLCanvasElement, CanvasRenderingContext2D | null] => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    return [canvas, canvas.getContext("2d")];
  };

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const [canvas, ctx] = makeCanvas();
      if (ctx) {
        ctx.scale(dpr, dpr);
        ctx.drawImage(img, 0, 0, size, size);
      }
      canvasCache.set(key, canvas);
      resolve(canvas);
    };
    img.onerror = () => {
      // Fallback: empty canvas
      const [canvas] = makeCanvas();
      canvasCache.set(key, canvas);
      resolve(canvas);
    };
    img.src = "/images/lander.svg";
  });
}
