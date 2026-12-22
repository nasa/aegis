/**
 * Browser-mode tests for Fluent emoji SVGs in `EmojiRenderer` and `renderEmojiToCanvas`.
 *
 * `getFluentEmojiSvg` is mocked so these tests do not depend on which emojis the Fluent set
 * includes. Existing public SVGs stand in for Fluent emoji SVGs (including the pick-an-icon icon),
 * and a missing URL exercises the system font fallback for an SVG that fails to load.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as EmojisModule from "utils/emojis";
import Feature from "ol/Feature";
import Map from "ol/Map";
import View from "ol/View";
import { Point } from "ol/geom";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { Style } from "ol/style";
import { createEmojiIcon } from "components/interface/map/utils/emojiIcon";
import { EmojiRenderer } from "components/interface/emojis";
import {
  renderEmojiToCanvas,
  subscribeToFluentEmojiSvgLoads,
} from "components/interface/map/utils/emojiRenderer";
import { createReactHarness, type ReactHarness } from "./helpers/reactBrowserHarness";

const SVG_UNIFIED = "1f9d1-200d-1f680";
const SPLIT_GLYPH_SVG_UNIFIED = "1f9d1-1f680";
const MISSING_SVG_UNIFIED = "1f6f8";
const PICK_AN_ICON_SVG_SRC = "/images/lander.svg";

vi.mock("utils/emojis", async (importOriginal) => {
  const original = await importOriginal<typeof EmojisModule>();
  return {
    ...original,
    getFluentEmojiSvg: (iconValue: string) => {
      if (iconValue === "1f9d1-200d-1f680") return { src: "/images/station.svg", alt: "🧑‍🚀" };
      if (iconValue === "1f9d1-1f680") return { src: "/images/station.svg", alt: "🧑🚀" };
      if (iconValue === "1f6f8") return { src: "/images/missing-fluent-emoji.svg", alt: "🛸" };
      if (iconValue === "2754") return { src: "/images/lander.svg", alt: "❔" };
      return undefined;
    },
  };
});

function countNonTransparentPixels(canvas: HTMLCanvasElement): number {
  const ctx = canvas.getContext("2d")!;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let alpha = 3; alpha < data.length; alpha += 4) {
    if (data[alpha] > 0) count++;
  }
  return count;
}

/** Resolves after the next Fluent emoji SVG load (or load failure) is drawn into a marker canvas. */
function nextFluentEmojiSvgLoad(): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = subscribeToFluentEmojiSvgLoads(() => {
      unsubscribe();
      resolve();
    });
  });
}

describe("renderEmojiToCanvas with Fluent emoji SVGs", () => {
  it("shows the system font glyph until the SVG loads, then draws the SVG with a shadow", async () => {
    const size = 40;
    const svgLoaded = nextFluentEmojiSvgLoad();
    const canvas = renderEmojiToCanvas(SVG_UNIFIED, size);
    // The marker is never blank, so it is visible and clickable before the SVG loads.
    expect(countNonTransparentPixels(canvas)).toBeGreaterThan(20);
    const glyphPixels = canvas.toDataURL();

    await svgLoaded;
    expect(countNonTransparentPixels(canvas)).toBeGreaterThan(20);
    expect(canvas.toDataURL()).not.toBe(glyphPixels);
    // Compare with the same artwork at the same scale. Blur extent varies by browser.
    const artwork = new Image();
    artwork.src = "/images/station.svg";
    await artwork.decode();
    const unshadowed = canvas.cloneNode() as HTMLCanvasElement;
    const inset = canvas.width / 8;
    unshadowed.getContext("2d")!.drawImage(artwork, inset, inset, 6 * inset, 6 * inset);
    expect(countNonTransparentPixels(canvas)).toBeGreaterThan(
      countNonTransparentPixels(unshadowed)
    );
    expect(renderEmojiToCanvas(SVG_UNIFIED, size)).toBe(canvas);
  });

  it("keeps the glyph on failure and repaints the same canvas when a later marker retries", async () => {
    const svgFailed = nextFluentEmojiSvgLoad();
    const canvas = renderEmojiToCanvas(MISSING_SVG_UNIFIED, 32);
    const glyphPixels = canvas.toDataURL();
    await svgFailed;
    expect(countNonTransparentPixels(canvas)).toBeGreaterThan(20);
    expect(canvas.toDataURL()).toBe(glyphPixels);

    const recoveredImage = new Image();
    const imageConstructor = vi.spyOn(window, "Image").mockImplementation(function () {
      return recoveredImage;
    });
    try {
      const retried = nextFluentEmojiSvgLoad();
      expect(renderEmojiToCanvas(MISSING_SVG_UNIFIED, 32)).toBe(canvas);
      expect(renderEmojiToCanvas(MISSING_SVG_UNIFIED, 32)).toBe(canvas);
      expect(imageConstructor).toHaveBeenCalledTimes(1);
      recoveredImage.src = "/images/station.svg";
      await retried;
      expect(canvas.toDataURL()).not.toBe(glyphPixels);
    } finally {
      imageConstructor.mockRestore();
    }
  });

  it("draws the pick-an-icon icon, never the system font glyph, for an emoji without an SVG", async () => {
    const svgLoaded = nextFluentEmojiSvgLoad();
    const unsupported = renderEmojiToCanvas("1f534", 36);
    const pickAnIcon = renderEmojiToCanvas("2754", 36);
    // Before the SVG loads, both show the ❔ glyph rather than 🔴.
    expect(unsupported.toDataURL()).toBe(pickAnIcon.toDataURL());
    const glyphPixels = unsupported.toDataURL();
    await svgLoaded;
    await expect.poll(() => unsupported.toDataURL()).not.toBe(glyphPixels);
    await expect.poll(() => pickAnIcon.toDataURL()).toBe(unsupported.toDataURL());
    expect(countNonTransparentPixels(unsupported)).toBeGreaterThan(20);
  });

  it("stops notifying a listener after it unsubscribes", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToFluentEmojiSvgLoads(listener);
    unsubscribe();
    const svgLoaded = nextFluentEmojiSvgLoad();
    renderEmojiToCanvas(SVG_UNIFIED, 24);
    await svgLoaded;
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("map marker with a Fluent emoji SVG", () => {
  let mapElement: HTMLDivElement;
  let map: Map;
  afterEach(() => {
    map.setTarget(undefined);
    map.dispose();
    mapElement.remove();
  });

  function centerPixelAlpha(): number {
    const layerCanvas = mapElement.querySelector("canvas")!;
    const ctx = layerCanvas.getContext("2d")!;
    return ctx.getImageData(layerCanvas.width / 2, layerCanvas.height / 2, 1, 1).data[3];
  }

  function nextRenderComplete(): Promise<void> {
    return new Promise((resolve) => map.once("rendercomplete", () => resolve()));
  }

  it("repaints the marker once its SVG loads into the canvas", async () => {
    mapElement = document.createElement("div");
    mapElement.style.width = "120px";
    mapElement.style.height = "120px";
    document.body.appendChild(mapElement);
    const svgLoaded = nextFluentEmojiSvgLoad();
    map = new Map({
      target: mapElement,
      controls: [],
      layers: [
        new VectorLayer({
          source: new VectorSource({ features: [new Feature(new Point([0, 0]))] }),
          style: new Style({ image: createEmojiIcon(SVG_UNIFIED, 44) }),
        }),
      ],
      view: new View({ center: [0, 0], zoom: 2 }),
    });
    // Same repaint hook that MapProvider installs.
    const unsubscribe = subscribeToFluentEmojiSvgLoads(() => map.render());
    try {
      await svgLoaded;
      await nextRenderComplete();
      expect(centerPixelAlpha()).toBeGreaterThan(0);
    } finally {
      unsubscribe();
    }
  });
});

describe("EmojiRenderer with Fluent emoji SVGs", () => {
  let harness: ReactHarness;
  beforeEach(() => {
    harness = createReactHarness();
  });
  afterEach(() => harness.unmount());

  it("renders a ZWJ sequence as one SVG image, not its separate parts", async () => {
    harness.render(<EmojiRenderer iconValue={SVG_UNIFIED} />);
    const images = harness.container.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe("/images/station.svg");
    expect(images[0].alt).toBe("🧑‍🚀");
    expect(harness.container.textContent).toBe("");
  });

  it("sizes the SVG like a system font glyph, ignoring the image icon size", () => {
    harness.render(
      <div style={{ fontSize: "20px" }}>
        <EmojiRenderer iconValue={SVG_UNIFIED} customSizeEm={1.5} imageClassName="imageSizing" />
      </div>
    );
    const image = harness.container.querySelector("img")!;
    expect(image.style.width).toBe("1em");
    expect(image.style.height).toBe("1em");
    expect(image.className).toBe("");
    expect(image.getBoundingClientRect().width).toBe(20);
  });

  it("centers the SVG in a single emoji glyph box even when the system font splits the glyph", () => {
    harness.render(
      <div style={{ fontSize: "20px" }}>
        <div style={{ display: "flex", width: "40px" }}>
          <span data-testid="systemGlyph">🚀</span>
        </div>
        <div style={{ display: "flex", width: "40px" }}>
          <EmojiRenderer iconValue={SPLIT_GLYPH_SVG_UNIFIED} />
        </div>
      </div>
    );
    const systemGlyphBounds = harness.container
      .querySelector('[data-testid="systemGlyph"]')!
      .getBoundingClientRect();
    const image = harness.container.querySelector("img")!;
    const glyphBoxBounds = image.parentElement!.getBoundingClientRect();
    const imageBounds = image.getBoundingClientRect();

    expect(glyphBoxBounds.width).toBeCloseTo(systemGlyphBounds.width, 1);
    expect(glyphBoxBounds.left).toBeCloseTo(systemGlyphBounds.left, 1);
    expect(imageBounds.left + imageBounds.width / 2).toBeCloseTo(
      glyphBoxBounds.left + glyphBoxBounds.width / 2,
      1
    );
    expect(image.parentElement!.textContent).toBe("");
  });

  it("wraps the SVG in textClassName like system font text", () => {
    harness.render(<EmojiRenderer iconValue={SVG_UNIFIED} textClassName="glyphWrapper" />);
    const wrapper = harness.container.querySelector("span.glyphWrapper");
    expect(wrapper?.querySelector("img")?.alt).toBe("🧑‍🚀");
  });

  it("loads the SVG immediately instead of lazily", () => {
    harness.render(<EmojiRenderer iconValue={SVG_UNIFIED} />);
    expect(harness.container.querySelector("img")!.getAttribute("loading")).toBeNull();
  });

  it("falls back to system font text when the SVG fails to load", async () => {
    harness.render(<EmojiRenderer iconValue={MISSING_SVG_UNIFIED} />);
    await expect.poll(() => harness.container.querySelector("img")).toBeNull();
    expect(harness.container.textContent).toBe("🛸");
  });

  it.each([
    ["an emoji", "1f534"],
    ["a literal emoji character", "🔴"],
    ["a hex value that is not a valid code point", "110000"],
  ])("renders the pick-an-icon SVG, never system font text, for %s without an SVG", (_, value) => {
    harness.render(<EmojiRenderer iconValue={value} />);
    const images = harness.container.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe(PICK_AN_ICON_SVG_SRC);
    expect(images[0].alt).toBe("❔");
    expect(harness.container.textContent).toBe("");
  });
});
