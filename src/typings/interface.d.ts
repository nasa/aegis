type IconProp = import("@fortawesome/fontawesome-svg-core").IconProp;

interface PaneType {
  title: string;
  leftPane: React.FunctionComponent;
  rightPane: React.FunctionComponent;
  color: string;
  icon?: IconProp;
  svgComponent?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  fullScreen: boolean;
}

type PaneTypes = {
  [key in InterfaceSection]?: PaneType;
};

interface PanelType {
  title: string;
  panel: React.FunctionComponent;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  panelProps?: React.ComponentProps<any>;
  selectedColor: string;
  unselectedColor?: string;
  icon?: IconProp;
  svgComponent?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  ariaLabel?: string;
  statusDescription?: string;
  panelGroup?: string[];
}

interface PanelTypes {
  [key: string]: PanelType;
}

interface Option {
  name: string;
  value: string;
}

type saveButtonState = "enabled" | "disabled" | "pending";

/** Whether a notification dialog blocks the page (native modal `<dialog>`) or is a non-blocking notification. */
type NotificationDialogMode = "blocking" | "nonBlocking";

/** Which buttons a notification dialog shows. */
type NotificationDialogButtons = "ok" | "okCancel" | "none";

/** Where a notification dialog is placed in the window. */
type NotificationDialogPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

/** Color of a notification dialog's accent border and timer progress bar. */
type NotificationDialogVariant = "default" | "info" | "success" | "warning" | "error";

/** Options accepted by `showNotificationDialog`. */
interface NotificationDialogOptions {
  /** Body text. Newlines are preserved. */
  message: string;
  /** Optional heading above the message. */
  title?: string;
  /** Defaults to `"blocking"`, which behaves like the native `alert()` / `confirm()`. */
  mode?: NotificationDialogMode;
  /** Defaults to `"ok"` for blocking dialogs and `"none"` for non-blocking ones. */
  buttons?: NotificationDialogButtons;
  /** Defaults to `"top-center"` for blocking dialogs and `"top-right"` for non-blocking ones. */
  position?: NotificationDialogPosition;
  /**
   * Milliseconds before the dialog dismisses itself, with a timer progress bar, or `false` to
   * require the user to dismiss it. Defaults to `false` for blocking dialogs and 5000 for
   * non-blocking ones.
   */
  autoCloseMs?: number | false;
  /** Defaults to `"default"`. */
  variant?: NotificationDialogVariant;
  /** Shows a close (×) button in the corner. Defaults to `true` for non-blocking dialogs and `false` for blocking ones. Always shown when the dialog would otherwise have no way to be dismissed. */
  showCloseButton?: boolean;
  /** Pauses the auto-dismiss timer while the pointer is over the dialog. Defaults to `true`. */
  pauseOnHover?: boolean;
  /** Pauses the auto-dismiss timer while the browser window does not have focus. Defaults to `true`. */
  pauseOnFocusLoss?: boolean;
  /** Defaults to `"OK"`. */
  okLabel?: string;
  /** Defaults to `"Cancel"`. */
  cancelLabel?: string;
}

/** A notification dialog waiting in the queue or on screen, with its defaults resolved. */
interface ActiveNotificationDialog extends Required<Omit<NotificationDialogOptions, "title">> {
  id: number;
  title?: string;
  resolve: (confirmed: boolean) => void;
}
