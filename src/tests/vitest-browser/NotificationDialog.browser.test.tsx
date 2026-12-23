/**
 * Browser-mode tests for the notification dialog: blocking (native modal `<dialog>`) and
 * non-blocking modes, button sets, positions, the queue of blocking dialogs, and the
 * auto-dismiss timer with its progress bar.
 */

import { page, userEvent } from "vitest/browser";
import "styles/globals.css";
import {
  NotificationDialogHost,
  dismissAllNotificationDialogs,
  showNotificationDialog,
} from "components/notificationDialog";
import { createReactHarness, type ReactHarness } from "./map/helpers/reactBrowserHarness";

let harness: ReactHarness;

/** Tracks whether a promise has settled without awaiting it. */
function trackSettlement(promise: Promise<boolean>) {
  const state: { settled: boolean; value: boolean | undefined } = {
    settled: false,
    value: undefined,
  };
  promise.then((value) => {
    state.settled = true;
    state.value = value;
  });
  return state;
}

beforeEach(() => {
  harness = createReactHarness();
  harness.render(
    <>
      <button type="button" data-testid="page-button">
        Page button
      </button>
      <NotificationDialogHost />
    </>
  );
});

afterEach(() => {
  dismissAllNotificationDialogs();
  harness.unmount();
});

describe("blocking notification dialog", () => {
  it("opens a native modal dialog with only OK by default and resolves true on OK", async () => {
    const result = showNotificationDialog({ title: "Saved", message: "Line one\nLine two" });

    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toBeVisible();
    const dialogElement = dialog.element() as HTMLDialogElement;
    expect(dialogElement.tagName).toBe("DIALOG");
    expect(dialogElement.matches(":modal")).toBe(true);
    await expect.element(dialog).toHaveAccessibleName("Saved");
    await expect.element(dialog).toHaveAccessibleDescription("Line one Line two");
    await expect.element(dialog.getByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    await expect.element(dialog.getByRole("button", { name: "Close" })).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId("notification-dialog-progress-bar"))
      .not.toBeInTheDocument();
    // OK is focused like the native alert/confirm.
    await expect.element(dialog.getByRole("button", { name: "OK" })).toHaveFocus();

    await dialog.getByRole("button", { name: "OK" }).click();
    await expect(result).resolves.toBe(true);
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("makes the rest of the page inert while open", async () => {
    const pageButtonClicks = vi.fn();
    const pageButton = page.getByTestId("page-button").element() as HTMLButtonElement;
    pageButton.addEventListener("click", pageButtonClicks);

    showNotificationDialog({ message: "Blocking" });
    await expect.element(page.getByRole("alertdialog")).toBeVisible();

    // A modal dialog makes everything outside it inert, so the page button cannot be focused.
    pageButton.focus();
    expect(document.activeElement).not.toBe(pageButton);
    expect(document.elementFromPoint(1, 1)?.closest("[data-testid='page-button']")).toBeNull();
  });

  it("shows OK and Cancel for okCancel and resolves false on Cancel", async () => {
    const result = showNotificationDialog({
      message: "Delete this station?",
      buttons: "okCancel",
      okLabel: "Delete",
      cancelLabel: "Keep",
    });

    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByRole("button", { name: "Delete" })).toHaveFocus();
    await dialog.getByRole("button", { name: "Keep" }).click();
    await expect(result).resolves.toBe(false);
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("resolves false when Escape dismisses it", async () => {
    const result = showNotificationDialog({ message: "Proceed?", buttons: "okCancel" });
    await expect.element(page.getByRole("alertdialog")).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect(result).resolves.toBe(false);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("forces a close button when there are no buttons and no timer", async () => {
    const result = showNotificationDialog({ message: "No buttons", buttons: "none" });

    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByRole("button", { name: "OK" })).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(result).resolves.toBe(false);
  });

  it("shows queued blocking dialogs one at a time in request order", async () => {
    const first = showNotificationDialog({ message: "First" });
    const second = trackSettlement(
      showNotificationDialog({ message: "Second", buttons: "okCancel" })
    );

    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toMatchTextContent(/First/);
    expect(document.querySelectorAll("dialog")).toHaveLength(1);

    await dialog.getByRole("button", { name: "OK" }).click();
    await expect(first).resolves.toBe(true);
    await expect.element(dialog).toMatchTextContent(/Second/);
    expect((dialog.element() as HTMLDialogElement).matches(":modal")).toBe(true);
    expect(second.settled).toBe(false);

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await vi.waitFor(() => expect(second).toEqual({ settled: true, value: false }));
  });

  it("auto-dismisses with a progress bar when autoCloseMs is set", async () => {
    const result = showNotificationDialog({
      message: "Closing soon",
      autoCloseMs: 1500,
      pauseOnHover: false,
      pauseOnFocusLoss: false,
    });

    await expect.element(page.getByTestId("notification-dialog-progress-bar")).toBeVisible();
    await expect(result).resolves.toBe(false);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each([
    ["top-left", "top", "left"],
    ["top-right", "top", "right"],
    ["bottom-left", "bottom", "left"],
    ["bottom-right", "bottom", "right"],
  ] as const)("places a blocking dialog at %s", async (position, vertical, horizontal) => {
    showNotificationDialog({ message: `At ${position}`, position });

    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toBeVisible();
    const rect = dialog.element().getBoundingClientRect();
    const edgeGap = 40;
    if (vertical === "top") expect(rect.top).toBeLessThan(edgeGap);
    else expect(window.innerHeight - rect.bottom).toBeLessThan(edgeGap);
    if (horizontal === "left") expect(rect.left).toBeLessThan(edgeGap);
    else expect(window.innerWidth - rect.right).toBeLessThan(edgeGap);
  });
});

describe("non-blocking notification", () => {
  it("leaves the page usable, has no buttons, and auto-dismisses after 5 s by default", async () => {
    const result = trackSettlement(
      showNotificationDialog({ message: "Saved", mode: "nonBlocking" })
    );

    const notification = page.getByRole("status");
    await expect.element(notification).toMatchTextContent(/Saved/);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    await expect.element(notification.getByRole("button", { name: "OK" })).not.toBeInTheDocument();
    await expect.element(notification.getByRole("button", { name: "Close" })).toBeVisible();
    const progressBar = page.getByTestId("notification-dialog-progress-bar");
    await expect.element(progressBar).toBeVisible();
    expect(getComputedStyle(progressBar.element()).animationDuration).toBe("5s");
    expect(result.settled).toBe(false);
    dismissAllNotificationDialogs();
    await vi.waitFor(() => expect(result).toEqual({ settled: true, value: false }));
    await expect.element(notification).not.toBeInTheDocument();

    // The page stays interactive while a notification is shown. No timer, so a slow click
    // cannot outlast it.
    const sticky = trackSettlement(
      showNotificationDialog({ message: "Still here", mode: "nonBlocking", autoCloseMs: false })
    );
    await expect.element(page.getByRole("status")).toBeVisible();
    const pageButtonClicks = vi.fn();
    page.getByTestId("page-button").element().addEventListener("click", pageButtonClicks);
    await page.getByTestId("page-button").click();
    expect(pageButtonClicks).toHaveBeenCalledTimes(1);
    expect(sticky.settled).toBe(false);
  });

  it("auto-dismisses after autoCloseMs and resolves false", async () => {
    const result = showNotificationDialog({
      message: "Quick",
      mode: "nonBlocking",
      autoCloseMs: 1500,
      pauseOnHover: false,
      pauseOnFocusLoss: false,
    });
    await expect.element(page.getByRole("status")).toBeVisible();
    await expect(result).resolves.toBe(false);
    await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  });

  it("stays until dismissed when autoCloseMs is false", async () => {
    const result = trackSettlement(
      showNotificationDialog({ message: "Sticky", mode: "nonBlocking", autoCloseMs: false })
    );
    await expect.element(page.getByRole("status")).toBeVisible();
    await expect
      .element(page.getByTestId("notification-dialog-progress-bar"))
      .not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(result.settled).toBe(false);

    await page.getByRole("status").getByRole("button", { name: "Close" }).click();
    await vi.waitFor(() => expect(result).toEqual({ settled: true, value: false }));
    await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  });

  it("pauses the timer while hovered and resumes when the pointer leaves", async () => {
    const result = trackSettlement(
      showNotificationDialog({
        message: "Hover me",
        mode: "nonBlocking",
        autoCloseMs: 1500,
        pauseOnFocusLoss: false,
      })
    );
    const notification = page.getByTestId("notification-dialog");
    await notification.hover();
    const progressBar = page.getByTestId("notification-dialog-progress-bar");
    await expect.element(progressBar).toHaveAttribute("data-paused", "true");
    expect(getComputedStyle(progressBar.element()).animationPlayState).toBe("paused");

    // Stay hovered for longer than the full timer.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(result.settled).toBe(false);

    await page.getByTestId("page-button").hover();
    await vi.waitFor(() => expect(result).toEqual({ settled: true, value: false }), {
      timeout: 3000,
    });
  });

  it("does not pause on hover when pauseOnHover is false", async () => {
    const result = showNotificationDialog({
      message: "No pause",
      mode: "nonBlocking",
      autoCloseMs: 1500,
      pauseOnHover: false,
      pauseOnFocusLoss: false,
    });
    await page.getByTestId("notification-dialog").hover();
    await expect(result).resolves.toBe(false);
  });

  it("can show OK and Cancel and resolves true on OK", async () => {
    const result = showNotificationDialog({
      message: "Undo the move?",
      mode: "nonBlocking",
      buttons: "okCancel",
      autoCloseMs: false,
    });
    await page.getByRole("status").getByRole("button", { name: "OK" }).click();
    await expect(result).resolves.toBe(true);
  });

  it("stacks notifications at the same position and uses alert role for errors", async () => {
    showNotificationDialog({ message: "One", mode: "nonBlocking", autoCloseMs: false });
    showNotificationDialog({
      message: "Two",
      mode: "nonBlocking",
      autoCloseMs: false,
      variant: "error",
    });

    const stack = page.getByTestId("notification-dialog-stack-top-right");
    await expect.element(stack).toBeVisible();
    expect(stack.element().querySelectorAll("[data-testid='notification-dialog']")).toHaveLength(2);
    await expect.element(page.getByRole("alert")).toMatchTextContent(/Two/);
    const [firstBox, secondBox] = stack
      .element()
      .querySelectorAll("[data-testid='notification-dialog']");
    expect(firstBox.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      secondBox.getBoundingClientRect().top
    );
  });

  it.each([
    ["top-left", "top", "left"],
    ["top-center", "top", "center"],
    ["top-right", "top", "right"],
    ["bottom-left", "bottom", "left"],
    ["bottom-center", "bottom", "center"],
    ["bottom-right", "bottom", "right"],
  ] as const)("places a non-blocking stack at %s", async (position, vertical, horizontal) => {
    showNotificationDialog({
      message: `At ${position}`,
      mode: "nonBlocking",
      position,
      autoCloseMs: false,
    });

    const stack = page.getByTestId(`notification-dialog-stack-${position}`);
    await expect.element(stack).toBeVisible();
    const rect = stack.element().getBoundingClientRect();
    const edgeGap = 40;
    if (vertical === "top") expect(rect.top).toBeLessThan(edgeGap);
    else expect(window.innerHeight - rect.bottom).toBeLessThan(edgeGap);
    if (horizontal === "left") expect(rect.left).toBeLessThan(edgeGap);
    else if (horizontal === "right") expect(window.innerWidth - rect.right).toBeLessThan(edgeGap);
    else expect(Math.abs(rect.left + rect.width / 2 - window.innerWidth / 2)).toBeLessThan(2);
  });

  it("renders in the top layer when a modal dialog is already open", async () => {
    const appDialog = document.createElement("dialog");
    appDialog.textContent = "App dialog";
    document.body.appendChild(appDialog);
    appDialog.showModal();

    try {
      const result = showNotificationDialog({
        message: "Above",
        mode: "nonBlocking",
        autoCloseMs: 1500,
        pauseOnHover: false,
        pauseOnFocusLoss: false,
      });
      const stack = page.getByTestId("notification-dialog-stack-top-right");
      await expect.element(stack).toBeVisible();
      expect(stack.element().matches(":popover-open")).toBe(true);
      // The open modal makes the notification inert, but its timer still dismisses it.
      await expect(result).resolves.toBe(false);
    } finally {
      appDialog.close();
      appDialog.remove();
    }
  });
});

describe("dismissAllNotificationDialogs", () => {
  it("dismisses queued and visible dialogs of both modes", async () => {
    const blocking = showNotificationDialog({ message: "Blocking" });
    const queued = showNotificationDialog({ message: "Queued" });
    const nonBlocking = showNotificationDialog({
      message: "Toast",
      mode: "nonBlocking",
      autoCloseMs: false,
    });
    await expect.element(page.getByRole("alertdialog")).toBeVisible();

    dismissAllNotificationDialogs();
    await expect(Promise.all([blocking, queued, nonBlocking])).resolves.toEqual([
      false,
      false,
      false,
    ]);
    await expect.element(page.getByTestId("notification-dialog")).not.toBeInTheDocument();
  });
});
