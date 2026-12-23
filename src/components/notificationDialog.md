# Notification dialog

`showNotificationDialog` (in `notificationDialog.tsx`) replaces `window.alert`, `window.confirm`
and toast notifications. Do not call the native `alert()` / `confirm()` in client code.

## Usage

```ts
import { showNotificationDialog } from "components/notificationDialog";

// alert() replacement: blocking, OK only.
await showNotificationDialog({ message: "Station not deleted." });

// confirm() replacement: resolves true only when OK is clicked.
const confirmed = await showNotificationDialog({
  message: "Delete this POI?",
  buttons: "okCancel",
});

// Toast: non-blocking, no buttons, auto-dismisses after 5 s with a progress bar.
showNotificationDialog({ message: "Saved", mode: "nonBlocking", variant: "success" });
```

The promise resolves `true` only for OK. Cancel, Escape, the close (×) button, the auto-dismiss
timer and `dismissAllNotificationDialogs()` all resolve `false`.

## Options

Types are ambient (`NotificationDialogOptions` in `src/typings/interface.d.ts`).

| Option                            | Blocking default | Non-blocking default | Values                                                                                          |
| --------------------------------- | ---------------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| `mode`                            | `"blocking"`     |                      | `"blocking"`, `"nonBlocking"`                                                                   |
| `buttons`                         | `"ok"`           | `"none"`             | `"ok"`, `"okCancel"`, `"none"`                                                                  |
| `position`                        | `"top-center"`   | `"top-right"`        | `top-left`, `top-center`, `top-right`, `center`, `bottom-left`, `bottom-center`, `bottom-right` |
| `autoCloseMs`                     | `false`          | `5000`               | milliseconds, or `false` to require dismissal                                                   |
| `showCloseButton`                 | `false`          | `true`               | forced on when `buttons: "none"` and `autoCloseMs: false`                                       |
| `variant`                         | `"default"`      | `"default"`          | `default`, `info`, `success`, `warning`, `error` (accent border and progress bar color)         |
| `pauseOnHover`                    | `true`           | `true`               | pauses the timer while the pointer is over the dialog                                           |
| `pauseOnFocusLoss`                | `true`           | `true`               | pauses the timer while the browser window is not focused                                        |
| `title`, `okLabel`, `cancelLabel` |                  |                      | optional text                                                                                   |

## How it works

- A module-level store holds the queued dialogs, so the function can be called from components,
  thunks and `http-client` functions without a React context. `NotificationDialogHost`, mounted
  once in `src/index.tsx`, renders the store with `useSyncExternalStore`. Nothing is shown if the
  host is not mounted (for example, in node Vitest tests).
- **Blocking** dialogs render as a native `<dialog>` opened with `showModal()`, with
  `role="alertdialog"`. The page behind is inert, OK gets focus, and Escape dismisses (the
  dialog's `close` event resolves `false`). Only the oldest blocking dialog is shown; the rest
  wait in request order, like native alerts.
- **Non-blocking** notifications at the same position share one stack rendered as a
  `popover="manual"` element, so they sit in the browser top layer above an app `<dialog>` that
  is already open. While any modal dialog is open, the page outside it, including the stack, is
  inert, so its buttons cannot be clicked until the modal closes; the timer still runs.
  Warning and error notifications use `role="alert"`, the others `role="status"`.
- The timer is a CSS animation on the progress bar (`scaleX(1)` to `scaleX(0)` over
  `autoCloseMs`). Pausing sets `animation-play-state: paused`; `animationend` dismisses the
  dialog.

## Tests

- Component behavior: `src/tests/vitest-browser/NotificationDialog.browser.test.tsx`.
- Node tests spy on the export:
  `vi.spyOn(notificationDialog, "showNotificationDialog").mockResolvedValue(true)`.
- The mission browser harness mounts `<NotificationDialogHost />` and fails a test that leaves a
  dialog open. Answer dialogs with `answerNotificationDialog("ok" | "cancel", expectedMessage?)`
  from `src/tests/vitest-browser/behavior/browserAssertions.ts`, after the action that opens one.
- Component browser tests with their own harness either `vi.mock("components/notificationDialog", ...)`
  or render `<NotificationDialogHost />` and click the dialog (`page.getByRole("alertdialog")`).
- Playwright behavior specs use `answerNotificationDialog(page, "ok" | "cancel", expectedMessage?)`
  from `src/tests/playwright/behavior/planningHelpers.ts`. `page.on("dialog")` no longer sees
  these dialogs, and an unanswered one leaves the page inert.
