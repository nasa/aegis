import type { Locator, Page } from "@playwright/test";
import { expect } from "../fixtures/behavioralTest";

export async function openPlanningSection(
  page: Page,
  section: "station" | "poi" | "evas" | "mission"
): Promise<void> {
  await page.getByLabel(`${section} Section`, { exact: true }).click();
  if (section === "evas") {
    const showAll = page.getByLabel("Show All EVAs", { exact: true });
    if (await showAll.isVisible()) await showAll.click();
  }
  const title = {
    station: "Stations",
    poi: "Points of Interest",
    evas: "EVAs",
    mission: "Mission Configuration",
  }[section];
  await expect(
    page.getByLabel("leftPanelTitle", { exact: true }).filter({ hasText: title })
  ).toHaveText(title);
}

export async function enablePlanningEditMode(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await expect(page.locator("#aegis-tooltip")).toBeHidden();
  const toggle = page.getByLabel("globalEditToggle", { exact: true });
  await expect(toggle).toHaveAttribute("data-tooltip-content", /^Turn (On|Off) Edit Mode$/);
  if ((await toggle.getAttribute("data-tooltip-content")) === "Turn On Edit Mode") {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute("data-tooltip-content", "Turn Off Edit Mode");
}

export function planningField(page: Page, label: string): Locator {
  return page.locator(`div[aria-label="${label}"]:not([role="button"])`);
}

export async function openPlanningField(page: Page, label: string): Promise<Locator> {
  const trigger = planningField(page, label).locator(
    "xpath=ancestor::div[contains(@class, 'dialogContainerEditable')][1]"
  );
  await trigger.click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByLabel(label, { exact: true })).toBeVisible();
  return dialog;
}

export async function savePlanningField(page: Page, label: string, value: string): Promise<void> {
  const dialog = await openPlanningField(page, label);
  await dialog.getByLabel(label, { exact: true }).fill(value);
  await dialog.getByText("Save", { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(planningField(page, label)).toHaveText(value);
}

export async function cancelPlanningField(page: Page, label: string, value: string): Promise<void> {
  const previous = await planningField(page, label).innerText();
  const dialog = await openPlanningField(page, label);
  await dialog.getByLabel(label, { exact: true }).fill(value);
  await dialog.getByText("Cancel", { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(planningField(page, label)).toHaveText(previous);
}

export async function selectPlanningStation(page: Page, name: string): Promise<void> {
  await openPlanningSection(page, "station");
  const title = planningField(page, "Station");
  if (!(await title.isVisible()) || (await title.textContent()) !== name) {
    await page
      .getByLabel("stationList-item", { exact: true })
      .filter({ hasText: name })
      .getByText(name, { exact: true })
      .click();
  }
  await expect(planningField(page, "Station")).toHaveText(name);
}

export async function selectPlanningPoi(page: Page, name: string): Promise<void> {
  await openPlanningSection(page, "poi");
  const title = planningField(page, "POI");
  if (!(await title.isVisible()) || (await title.textContent()) !== name) {
    await page
      .getByLabel("poiList-item", { exact: true })
      .filter({ hasText: name })
      .getByText(name, { exact: true })
      .click();
  }
  await expect(planningField(page, "POI")).toHaveText(name);
}

export async function selectPlanningStationActions(page: Page, name: string): Promise<void> {
  await selectPlanningStation(page, name);
  await page.getByLabel("actions_panel", { exact: true }).click();
  await expect(page.getByText("Station Actions", { exact: true })).toBeVisible();
}

export function planningEvaRow(page: Page, name: string): Locator {
  return page
    .getByLabel("evaList-item", { exact: true })
    .filter({ has: page.getByText(name, { exact: true }) });
}

export async function selectPlanningEva(page: Page, name: string): Promise<void> {
  await openPlanningSection(page, "evas");
  // Clicking the selected EVA again deselects it.
  const title = planningField(page, "EVA Title");
  if (!(await title.isVisible()) || (await title.textContent()) !== name) {
    await planningEvaRow(page, name).getByText(name, { exact: true }).click();
  }
  await expect(planningField(page, "EVA Title")).toHaveText(name);
}

export async function choosePlanningEvaAction(
  page: Page,
  name: string,
  action: string
): Promise<void> {
  await planningEvaRow(page, name).locator('svg[data-icon="ellipsis-vertical"]').click();
  await page.locator("dialog[open]").getByText(action, { exact: true }).click();
}

export async function confirmPlanningDelete(page: Page, label: string): Promise<void> {
  await page.getByLabel(label, { exact: true }).click();
  await answerNotificationDialog(page, "ok");
}

/**
 * Waits for the open blocking notification dialog (`showNotificationDialog`), checks its message
 * when `expectedMessage` is given, clicks OK or Cancel, and waits for that dialog to close.
 * Returns the message.
 */
export async function answerNotificationDialog(
  page: Page,
  answer: "ok" | "cancel",
  expectedMessage?: string | RegExp
): Promise<string> {
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  const messageLocator = dialog.getByTestId("notification-dialog-message");
  if (expectedMessage !== undefined) await expect(messageLocator).toHaveText(expectedMessage);
  const message = (await messageLocator.textContent()) ?? "";
  const dialogHandle = await dialog.elementHandle();
  await dialog
    .getByRole("button", { name: answer === "ok" ? "OK" : "Cancel", exact: true })
    .click();
  // Wait for this dialog specifically; a queued dialog can open in its place right away.
  await expect.poll(() => dialogHandle?.evaluate((element) => element.isConnected)).toBe(false);
  return message;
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
