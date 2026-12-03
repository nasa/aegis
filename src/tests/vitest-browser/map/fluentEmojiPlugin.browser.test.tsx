/**
 * Unmocked check that the `aegis-fluent-emoji` Vite plugin serves the SVGs its index lists, so
 * `EmojiRenderer` shows a loaded image rather than falling back to the system font.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EmojiRenderer } from "components/interface/emojis";
import { getFluentEmojiSvg } from "utils/emojis";
import { createReactHarness, type ReactHarness } from "./helpers/reactBrowserHarness";

let harness: ReactHarness;
beforeEach(() => {
  harness = createReactHarness();
});
afterEach(() => harness.unmount());

describe("Fluent emoji SVGs from the Vite plugin", () => {
  it("serves an SVG for an indexed emoji and 404 for one without", async () => {
    const svgUrl = getFluentEmojiSvg("1f680")!.src;
    const response = await fetch(svgUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(await response.text()).toMatch(/^<svg /);

    const missingUrl = svgUrl.replace(/1f680\.svg$/, "1f1fa-1f1f8.svg");
    expect((await fetch(missingUrl)).status).toBe(404);
  });

  it("renders an indexed emoji as a loaded image", async () => {
    harness.render(<EmojiRenderer iconValue="1f680" />);
    const image = harness.container.querySelector("img")!;
    expect(image.alt).toBe("🚀");
    await expect.poll(() => image.complete && image.naturalWidth > 0).toBe(true);
    expect(harness.container.querySelector("img")).toBe(image);
  });
});
