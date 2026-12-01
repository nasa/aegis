import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { EmojiPicker } from "components/interface/emojis";
import { getFluentEmojiSvg } from "utils/emojis";
import { createReactHarness, type ReactHarness } from "./map/helpers/reactBrowserHarness";

let harness: ReactHarness;
beforeEach(() => {
  harness = createReactHarness();
});
afterEach(() => harness.unmount());

async function pickerButton(selector: string) {
  await expect
    .poll(() =>
      harness.container.querySelector("em-emoji-picker")?.shadowRoot?.querySelector(selector)
    )
    .toBeTruthy();
  return harness.container
    .querySelector("em-emoji-picker")
    .shadowRoot.querySelector<HTMLButtonElement>(selector);
}

describe("Emoji picker React integration", () => {
  it("selects Unicode and custom station emojis with the latest callback", async () => {
    const first = vi.fn();
    const next = vi.fn();
    harness.render(<EmojiPicker onEmojiSelect={first} />);
    (await pickerButton('button[aria-label="😀"]')).click();
    expect(first).toHaveBeenCalledWith(
      expect.objectContaining({ unified: "1f600" }),
      expect.anything()
    );

    harness.render(<EmojiPicker onEmojiSelect={next} />);
    (await pickerButton('button[aria-label="Artemis"]')).click();
    (await pickerButton('[data-id="artemis"] button[aria-posinset]')).click();
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ id: "station" }),
      expect.anything()
    );
    expect(first).toHaveBeenCalledTimes(1);
    expect(harness.container.querySelectorAll("em-emoji-picker")).toHaveLength(1);
  });

  it("survives StrictMode effect replay and removes the picker when closed", async () => {
    const onSelect = vi.fn();
    harness.render(
      <StrictMode>
        <EmojiPicker onEmojiSelect={onSelect} />
      </StrictMode>
    );
    (await pickerButton('button[aria-label="😀"]')).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(harness.container.querySelectorAll("em-emoji-picker")).toHaveLength(1);
    const previous = harness.container.querySelector("em-emoji-picker");
    harness.render(null);
    expect(previous.isConnected).toBe(false);
    harness.render(
      <StrictMode>
        <EmojiPicker onEmojiSelect={onSelect} />
      </StrictMode>
    );
    (await pickerButton('button[aria-label="😀"]')).click();
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(harness.container.querySelectorAll("em-emoji-picker")).toHaveLength(1);
  });

  it("saves the chosen skin tone, and that toned emoji has a Fluent emoji SVG", async () => {
    // emoji-mart keeps the chosen tone (3 = medium-light) in local storage.
    window.localStorage.setItem("emoji-mart.skin", "3");
    try {
      const onSelect = vi.fn();
      harness.render(<EmojiPicker onEmojiSelect={onSelect} />);
      await pickerButton('[aria-label="Choose default skin tone"]');
      (await pickerButton('button[aria-label="👍🏼"]')).click();
      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({ unified: "1f44d-1f3fc" }),
        expect.anything()
      );
      expect(getFluentEmojiSvg("1f44d-1f3fc")?.src).toMatch(/1f44d-1f3fc.*\.svg/);
    } finally {
      window.localStorage.removeItem("emoji-mart.skin");
    }
  });
});
