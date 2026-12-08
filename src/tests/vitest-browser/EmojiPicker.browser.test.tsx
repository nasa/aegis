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

async function pickerButton<T extends HTMLElement = HTMLButtonElement>(selector: string) {
  await expect
    .poll(() =>
      harness.container.querySelector("em-emoji-picker")?.shadowRoot?.querySelector(selector)
    )
    .toBeTruthy();
  return harness.container.querySelector("em-emoji-picker").shadowRoot.querySelector<T>(selector);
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

  it("ignores a saved skin tone, has no skin tone selector, and returns emojis without a tone", async () => {
    // emoji-mart keeps the chosen tone (3 = medium-light) in local storage.
    window.localStorage.setItem("emoji-mart.skin", "3");
    try {
      const onSelect = vi.fn();
      harness.render(<EmojiPicker onEmojiSelect={onSelect} />);
      (await pickerButton('button[aria-label="👍"]')).click();
      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({ unified: "1f44d" }),
        expect.anything()
      );
      const shadowRoot = harness.container.querySelector("em-emoji-picker")!.shadowRoot!;
      expect(shadowRoot.querySelector('[aria-label="Choose default skin tone"]')).toBeNull();
      expect(window.localStorage.getItem("emoji-mart.skin")).not.toBe("3");
    } finally {
      window.localStorage.removeItem("emoji-mart.skin");
    }
  });

  it("offers only emojis that have a Fluent emoji SVG", async () => {
    harness.render(<EmojiPicker onEmojiSelect={vi.fn()} />);
    const search = await pickerButton<HTMLInputElement>('input[type="search"]');
    const shadowRoot = harness.container.querySelector("em-emoji-picker")!.shadowRoot!;
    const resultButton = (label: string) =>
      shadowRoot.querySelector(`button[aria-label="${label}"]`);
    const searchFor = (query: string) => {
      search.value = query;
      search.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    };

    searchFor("rocket");
    await expect.poll(() => resultButton("🚀")).toBeTruthy();

    // Each search replaces the previous results, so 🚀 disappearing means the new results are shown.
    for (const [query, hiddenLabel] of [
      ["family", "👪"],
      ["family", "👨‍👩‍👧‍👦"],
      ["united states", "🇺🇸"],
    ]) {
      searchFor(query);
      await expect.poll(() => resultButton("🚀")).toBeNull();
      expect(resultButton(hiddenLabel)).toBeNull();
      for (const button of shadowRoot.querySelectorAll("button[aria-label]")) {
        const label = button.getAttribute("aria-label")!;
        if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(label)) {
          expect(getFluentEmojiSvg(label), label).toBeDefined();
        }
      }
      searchFor("rocket");
      await expect.poll(() => resultButton("🚀")).toBeTruthy();
    }
  });
});
