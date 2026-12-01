/**
 * Browser-mode tests for Fluent emoji SVGs in `EmojiRenderer` and `renderEmojiToCanvas`.
 *
 * `getFluentEmojiSvg` is mocked so these tests do not depend on which SVGs are in the emoji
 * emoji folder. An existing public SVG stands in for a Fluent emoji SVG, and a missing URL exercises
 * the system font fallback.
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
const MISSING_SVG_UNIFIED = "1f6f8";

vi.mock("utils/emojis", async (importOriginal) => {
  const original = await importOriginal<typeof EmojisModule>();
  return {
    ...original,
    getFluentEmojiSvg: (iconValue: string) => {
      if (iconValue === "1f9d1-200d-1f680") return { src: "/images/station.svg", alt: "🧑‍🚀" };
      if (iconValue === "1f6f8") return { src: "/images/missing-fluent-emoji.svg", alt: "🛸" };
      return undefined;
    },
  };
});

function countNonTransparentPixels(canvas: HTMLCanvasElement, inset = 0): number {
  const ctx = canvas.getContext("2d")!;
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const outsideInset = x < inset || x >= width - inset || y < inset || y >= height - inset;
      if (inset > 0 && !outsideInset) continue;
      if (data[(y * width + x) * 4 + 3] > 0) count++;
    }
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
  it("draws the SVG into the returned canvas with a shadow, then notifies listeners", async () => {
    const size = 40;
    const svgLoaded = nextFluentEmojiSvgLoad();
    const canvas = renderEmojiToCanvas(SVG_UNIFIED, size);
    expect(countNonTransparentPixels(canvas)).toBe(0);

    await svgLoaded;
    expect(countNonTransparentPixels(canvas)).toBeGreaterThan(20);
    // The SVG fills the center 75%; only the shadow paints the outer 12.5% margin.
    const marginDevicePx = Math.floor(canvas.width * 0.1);
    expect(countNonTransparentPixels(canvas, marginDevicePx)).toBeGreaterThan(0);
    expect(renderEmojiToCanvas(SVG_UNIFIED, size)).toBe(canvas);
  });

  it("falls back to the system font glyph when the SVG fails to load", async () => {
    const svgFailed = nextFluentEmojiSvgLoad();
    const canvas = renderEmojiToCanvas(MISSING_SVG_UNIFIED, 32);
    await svgFailed;
    expect(countNonTransparentPixels(canvas)).toBeGreaterThan(20);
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

  it("falls back to system font text when the SVG fails to load", async () => {
    harness.render(<EmojiRenderer iconValue={MISSING_SVG_UNIFIED} />);
    await expect.poll(() => harness.container.querySelector("img")).toBeNull();
    expect(harness.container.textContent).toBe("🛸");
  });

  it("renders system font text for an emoji without a Fluent emoji SVG", () => {
    harness.render(<EmojiRenderer iconValue="1f534" />);
    expect(harness.container.querySelector("img")).toBeNull();
    expect(harness.container.textContent).toBe("🔴");
  });
});
