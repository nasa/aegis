import type { FunctionComponent } from "react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import styles from "./notification-dialog.module.css";

/** Default auto-dismiss time for non-blocking notifications. */
const DEFAULT_NON_BLOCKING_AUTO_CLOSE_MS = 5000;

/** Positions in the order their non-blocking stacks are rendered. */
const ALL_NOTIFICATION_DIALOG_POSITIONS: NotificationDialogPosition[] = [
  "top-left",
  "top-center",
  "top-right",
  "center",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

// Module-level store so `showNotificationDialog` can be called from anywhere (components,
// thunks, HTTP client functions) without a React context. `NotificationDialogHost` renders it.
let activeNotificationDialogs: ActiveNotificationDialog[] = [];
let nextNotificationDialogId = 1;
const notificationDialogListeners = new Set<() => void>();

function setActiveNotificationDialogs(nextDialogs: ActiveNotificationDialog[]): void {
  activeNotificationDialogs = nextDialogs;
  for (const listener of notificationDialogListeners) listener();
}

function subscribeToNotificationDialogs(listener: () => void): () => void {
  notificationDialogListeners.add(listener);
  return () => {
    notificationDialogListeners.delete(listener);
  };
}

function getActiveNotificationDialogs(): ActiveNotificationDialog[] {
  return activeNotificationDialogs;
}

/** Removes a dialog from the store and settles its promise. Does nothing if it was already removed. */
function resolveNotificationDialog(id: number, confirmed: boolean): void {
  const notification = activeNotificationDialogs.find((dialog) => dialog.id === id);
  if (!notification) return;
  setActiveNotificationDialogs(activeNotificationDialogs.filter((dialog) => dialog.id !== id));
  notification.resolve(confirmed);
}

/** Dismisses every queued and visible notification dialog; each promise resolves to `false`. */
export function dismissAllNotificationDialogs(): void {
  const dismissedDialogs = activeNotificationDialogs;
  setActiveNotificationDialogs([]);
  for (const dialog of dismissedDialogs) dialog.resolve(false);
}

/**
 * Shows a notification dialog and returns a promise that resolves to `true` when the user
 * clicks OK, and `false` when the dialog is dismissed any other way (Cancel, Escape, the
 * close button, or the auto-dismiss timer).
 *
 * - `mode: "blocking"` (default) opens a native modal `<dialog>`: the rest of the page is inert
 *   until it is dismissed, and Escape dismisses it. Blocking dialogs are shown one at a time in
 *   the order they were requested, like `alert()` / `confirm()`.
 * - `mode: "nonBlocking"` shows a notification that stacks with others at the same position and
 *   leaves the page usable.
 *
 * Requires `NotificationDialogHost` to be mounted once in the React tree.
 */
export function showNotificationDialog(options: NotificationDialogOptions): Promise<boolean> {
  const mode = options.mode ?? "blocking";
  const isBlocking = mode === "blocking";
  const buttons = options.buttons ?? (isBlocking ? "ok" : "none");
  const requestedAutoCloseMs =
    options.autoCloseMs ?? (isBlocking ? false : DEFAULT_NON_BLOCKING_AUTO_CLOSE_MS);
  const autoCloseMs =
    typeof requestedAutoCloseMs === "number" && requestedAutoCloseMs > 0
      ? requestedAutoCloseMs
      : false;
  const hasNoOtherWayToDismiss = buttons === "none" && autoCloseMs === false;

  return new Promise<boolean>((resolve) => {
    setActiveNotificationDialogs([
      ...activeNotificationDialogs,
      {
        id: nextNotificationDialogId++,
        message: options.message,
        title: options.title,
        mode,
        buttons,
        position: options.position ?? (isBlocking ? "top-center" : "top-right"),
        autoCloseMs,
        variant: options.variant ?? "default",
        showCloseButton: hasNoOtherWayToDismiss || (options.showCloseButton ?? !isBlocking),
        pauseOnHover: options.pauseOnHover ?? true,
        pauseOnFocusLoss: options.pauseOnFocusLoss ?? true,
        okLabel: options.okLabel ?? "OK",
        cancelLabel: options.cancelLabel ?? "Cancel",
        resolve,
      },
    ]);
  });
}

/** Title, message, buttons, close button and timer progress bar shared by both modes. */
const NotificationDialogContent: FunctionComponent<{
  notification: ActiveNotificationDialog;
  titleId: string;
  messageId: string;
}> = ({ notification, titleId, messageId }) => {
  const [isPointerOver, setIsPointerOver] = useState(false);
  const [windowHasFocus, setWindowHasFocus] = useState(true);
  const hasTimer = notification.autoCloseMs !== false;

  useEffect(() => {
    if (!hasTimer || !notification.pauseOnFocusLoss) return;
    const handleWindowBlur = () => setWindowHasFocus(false);
    const handleWindowFocus = () => setWindowHasFocus(true);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleWindowFocus);
    return () => {
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [hasTimer, notification.pauseOnFocusLoss]);

  const isTimerPaused =
    (notification.pauseOnHover && isPointerOver) ||
    (notification.pauseOnFocusLoss && !windowHasFocus);

  return (
    <div
      className={`${styles.notificationBox} ${styles[notification.variant]}`}
      data-testid="notification-dialog"
      data-mode={notification.mode}
      onMouseEnter={() => setIsPointerOver(true)}
      onMouseLeave={() => setIsPointerOver(false)}
    >
      {notification.showCloseButton && (
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close"
          onClick={() => resolveNotificationDialog(notification.id, false)}
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
      )}
      {notification.title && (
        <h3 id={titleId} className={styles.title}>
          {notification.title}
        </h3>
      )}
      <p id={messageId} className={styles.message} data-testid="notification-dialog-message">
        {notification.message}
      </p>
      {notification.buttons !== "none" && (
        <div className={styles.buttonRow}>
          {notification.buttons === "okCancel" && (
            <button
              type="button"
              className={styles.cancelButton}
              onClick={() => resolveNotificationDialog(notification.id, false)}
            >
              {notification.cancelLabel}
            </button>
          )}
          <button
            type="button"
            className={styles.okButton}
            data-notification-dialog-ok=""
            onClick={() => resolveNotificationDialog(notification.id, true)}
          >
            {notification.okLabel}
          </button>
        </div>
      )}
      {hasTimer && (
        <div
          className={styles.progressBar}
          data-testid="notification-dialog-progress-bar"
          data-paused={isTimerPaused}
          aria-hidden="true"
          style={{
            animationDuration: `${notification.autoCloseMs}ms`,
            animationPlayState: isTimerPaused ? "paused" : "running",
          }}
          onAnimationEnd={() => resolveNotificationDialog(notification.id, false)}
        />
      )}
    </div>
  );
};

/** A blocking notification rendered as a native modal `<dialog>`. */
const BlockingNotificationDialog: FunctionComponent<{
  notification: ActiveNotificationDialog;
}> = ({ notification }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // Focus OK like the native confirm(); showModal would otherwise focus the first button.
    dialog.querySelector<HTMLButtonElement>("[data-notification-dialog-ok]")?.focus();
  }, []);

  // No cleanup closes the dialog: removing it from the DOM takes it out of the top layer
  // without a close event, so `onClose` only fires for Escape or a browser-initiated close.
  return (
    <dialog
      ref={dialogRef}
      className={`${styles.blockingDialog} ${styles[notification.position]}`}
      role="alertdialog"
      aria-labelledby={notification.title ? titleId : messageId}
      aria-describedby={notification.title ? messageId : undefined}
      onClose={() => resolveNotificationDialog(notification.id, false)}
    >
      <NotificationDialogContent
        notification={notification}
        titleId={titleId}
        messageId={messageId}
      />
    </dialog>
  );
};

/** One non-blocking notification inside a stack. */
const NonBlockingNotification: FunctionComponent<{
  notification: ActiveNotificationDialog;
}> = ({ notification }) => {
  const titleId = useId();
  const messageId = useId();
  const isUrgent = notification.variant === "warning" || notification.variant === "error";

  return (
    <section
      role={isUrgent ? "alert" : "status"}
      aria-labelledby={notification.title ? titleId : messageId}
      aria-describedby={notification.title ? messageId : undefined}
    >
      <NotificationDialogContent
        notification={notification}
        titleId={titleId}
        messageId={messageId}
      />
    </section>
  );
};

/**
 * The non-blocking notifications at one position. Rendered as a manual popover so it sits in
 * the browser top layer, above any modal `<dialog>` that was already open.
 */
const NonBlockingNotificationStack: FunctionComponent<{
  position: NotificationDialogPosition;
  notifications: ActiveNotificationDialog[];
}> = ({ position, notifications }) => {
  const stackRef = useRef<HTMLDivElement>(null);
  const newestNotificationId = notifications[notifications.length - 1]?.id;

  // Re-show the popover whenever a notification is added so it moves above any modal dialog
  // opened after it.
  useEffect(() => {
    const stack = stackRef.current;
    if (!stack) return;
    if (stack.matches(":popover-open")) stack.hidePopover();
    stack.showPopover();
  }, [newestNotificationId]);

  return (
    <div
      ref={stackRef}
      popover="manual"
      className={`${styles.nonBlockingStack} ${styles[position]}`}
      data-testid={`notification-dialog-stack-${position}`}
    >
      {notifications.map((notification) => (
        <NonBlockingNotification key={notification.id} notification={notification} />
      ))}
    </div>
  );
};

/**
 * Renders the dialogs requested through `showNotificationDialog`. Mount exactly once, near the
 * root of the React tree.
 */
export const NotificationDialogHost: FunctionComponent = () => {
  const notifications = useSyncExternalStore(
    subscribeToNotificationDialogs,
    getActiveNotificationDialogs
  );
  const currentBlockingNotification = notifications.find(
    (notification) => notification.mode === "blocking"
  );

  return (
    <>
      {ALL_NOTIFICATION_DIALOG_POSITIONS.map((position) => {
        const notificationsAtPosition = notifications.filter(
          (notification) =>
            notification.mode === "nonBlocking" && notification.position === position
        );
        if (notificationsAtPosition.length === 0) return null;
        return (
          <NonBlockingNotificationStack
            key={position}
            position={position}
            notifications={notificationsAtPosition}
          />
        );
      })}
      {currentBlockingNotification && (
        <BlockingNotificationDialog
          key={currentBlockingNotification.id}
          notification={currentBlockingNotification}
        />
      )}
    </>
  );
};
