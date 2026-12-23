import { expect } from "vitest";
import type { Locator } from "vitest/browser";
import { page } from "vitest/browser";

export function exactText(value: string): RegExp {
  const normalized = value.trim().replace(/\s+/g, " ");
  return new RegExp(`^${normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

export function isVisible(locator: Locator): boolean {
  const element = locator.query();
  if (!element?.checkVisibility({ visibilityProperty: true })) return false;
  const bounds = element.getBoundingClientRect();
  return bounds.width > 0 && bounds.height > 0;
}

export async function setChecked(locator: Locator, checked: boolean): Promise<void> {
  const input = locator.element();
  if (!(input instanceof HTMLInputElement)) throw new Error("Expected a checkbox or radio input");
  if (input.checked !== checked) await locator.click();
}

/**
 * An emoji icon inside `container`: text with the system font, or an `<img>` whose alt is the
 * emoji character when a Fluent emoji SVG exists for it.
 */
export function emojiIcon(container: Locator, glyph: string): Locator {
  return container
    .getByText(glyph, { exact: true })
    .or(container.getByRole("img", { name: glyph, exact: true }));
}

/** The emoji an element shows: its text, or the alt of its Fluent emoji SVG `<img>`. */
export function shownEmoji(element: Element): string {
  return element.querySelector("img")?.alt ?? element.textContent?.trim() ?? "";
}

/**
 * Whether a marker canvas has any painted pixel. The canvas shows the system font glyph until its
 * Fluent emoji SVG loads and replaces it.
 */
export function canvasHasPaint(canvas: HTMLCanvasElement | undefined): boolean {
  if (!canvas) return false;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  for (let alphaIndex = 3; alphaIndex < data.length; alphaIndex += 4) {
    if (data[alphaIndex] > 0) return true;
  }
  return false;
}

/**
 * Waits for the open blocking notification dialog (`showNotificationDialog`), checks its message
 * when `expectedMessage` is given (a string must match exactly), clicks OK or Cancel, and waits
 * for that dialog to close. Returns the message.
 */
export async function answerNotificationDialog(
  answer: "ok" | "cancel",
  expectedMessage?: string | RegExp
): Promise<string> {
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog).toBeVisible();
  const dialogElement = dialog.element();
  const message =
    dialogElement.querySelector("[data-testid='notification-dialog-message']")?.textContent ?? "";
  if (typeof expectedMessage === "string") expect(message).toBe(expectedMessage);
  else if (expectedMessage) expect(message).toMatch(expectedMessage);
  await dialog
    .getByRole("button", { name: answer === "ok" ? "OK" : "Cancel", exact: true })
    .click();
  // Wait for this dialog specifically; a queued dialog can open in its place right away.
  await expect.poll(() => dialogElement.isConnected).toBe(false);
  return message;
}
