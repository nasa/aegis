/**
 * Browser-mode tests for the floating widgets in `MissionDockviewLayout`.
 *
 * Regression coverage for: resizing the floating Rex Menu widget from its edges let it grow past
 * the map onto the left/right/bottom panels. Dockview clamps floating-group resizing only to its
 * floating overlay host, which it sizes to the whole layout; the layout now pins that host to the
 * map panel's rect.
 */

import { page } from "vitest/browser";
import { configureStore } from "@reduxjs/toolkit";
import { assetSlice } from "store/asset";
import { Provider } from "react-redux";
import { MissionDockviewLayout } from "components/interface/dockview/MissionDockviewLayout";
import { interfaceSlice, initialState as interfaceInitialState } from "store/interface";
import { rexSlice, initialState as rexInitialState } from "store/rex";
import { createReactHarness, type ReactHarness } from "../map/helpers/reactBrowserHarness";

const mockMissionDoc: Partial<Mission> = { rexes: {} };

vi.mock("utils/useDocSelector", () => ({
  useMissionDocSelector: <TSel,>(selector: (doc: unknown) => TSel): TSel =>
    selector(mockMissionDoc as Mission),
  useDocSelector: (): undefined => undefined,
}));

vi.mock("components/interface/side-controls", () => ({
  BottomDrawerTab: (): null => null,
  BottomControlPanel: (): null => null,
  LeftDrawerTab: (): null => null,
  LeftControlPanel: (): null => null,
  NavGutter: (): null => null,
  RightDrawerTab: (): null => null,
  RightControlPanel: (): null => null,
}));

vi.mock("components/interface/map/AegisMapEditor", () => ({
  AegisMapEditor: (): null => null,
}));

vi.mock("components/interface/map/overlays/map-menu-pos", () => ({
  MapPositionMenu: (): null => null,
}));

vi.mock("components/interface/map/overlays/map-menu-assets", () => ({
  MapAssetsMenu: (): null => null,
}));

function makeStore() {
  return configureStore({
    reducer: {
      interface: interfaceSlice.reducer,
      rex: rexSlice.reducer,
      asset: assetSlice.reducer,
    },
    // The widget is available in every section, with no REX selected.
    preloadedState: {
      interface: {
        ...interfaceInitialState,
        sectionSelectedLabel: "station",
        rexMenuIsMinimized: false,
      },
      rex: { ...rexInitialState, selectedRexUuid: null },
    },
  });
}

let harness: ReactHarness;

function getRexMenuWidget(): HTMLElement | null {
  return (
    harness.container
      .querySelector("[data-testid='positions-floating-panel']")
      ?.closest<HTMLElement>(".dv-resize-container") ?? null
  );
}

function getMapRect(): DOMRect {
  return harness.container
    .querySelector<HTMLElement>("[data-testid='mission-panel-map']")!
    .getBoundingClientRect();
}

/**
 * Presses a resize handle, moves the pointer once at its starting point (dockview records the
 * initial size on the first move), then moves it to the target point and releases.
 */
function dragResizeHandle(handle: HTMLElement, target: { clientX: number; clientY: number }) {
  const handleRect = handle.getBoundingClientRect();
  const start = {
    clientX: handleRect.left + handleRect.width / 2,
    clientY: handleRect.top + handleRect.height / 2,
  };
  handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, ...start }));
  window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, ...start }));
  window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, ...target }));
  window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, ...target }));
}

beforeEach(async () => {
  await page.viewport(1600, 1000);
  harness = createReactHarness();
  harness.container.style.width = "1600px";
  harness.container.style.height = "1000px";
  harness.render(
    <Provider store={makeStore()}>
      <MissionDockviewLayout />
    </Provider>
  );
  await vi.waitFor(() => expect(getRexMenuWidget()).not.toBeNull());
});

afterEach(() => {
  harness.unmount();
});

describe("MissionDockviewLayout floating Rex Menu bounds", () => {
  it("keeps the widget and its minimize button inside a map narrower than the preferred minimum", async () => {
    await page.viewport(360, 900);
    harness.container.style.width = "360px";
    harness.container.style.height = "900px";
    await vi.waitFor(() => {
      const mapRect = getMapRect();
      const widget = getRexMenuWidget()!;
      const widgetRect = widget.getBoundingClientRect();
      expect(mapRect.width).toBeLessThan(325);
      expect(widgetRect.width).toBeGreaterThan(0);
      expect(widgetRect.left).toBeGreaterThanOrEqual(mapRect.left - 1);
      expect(widgetRect.right).toBeLessThanOrEqual(mapRect.right + 1);
      const close = widget.querySelector<HTMLElement>('[data-testid="rex-menu-minimize"]')!;
      expect(close.getBoundingClientRect().right).toBeLessThanOrEqual(mapRect.right + 1);
    });
    await page.getByTestId("rex-menu-minimize").click();
    await expect.element(page.getByTestId("rex-menu-minimize")).not.toBeVisible();
  });

  it("opens inside the map panel", () => {
    const widgetRect = getRexMenuWidget()!.getBoundingClientRect();
    const mapRect = getMapRect();
    expect(widgetRect.left).toBeGreaterThanOrEqual(mapRect.left - 1);
    expect(widgetRect.top).toBeGreaterThanOrEqual(mapRect.top - 1);
    expect(widgetRect.right).toBeLessThanOrEqual(mapRect.right + 1);
    expect(widgetRect.bottom).toBeLessThanOrEqual(mapRect.bottom + 1);
  });

  it("resizes the floating widget while the main layout is locked", () => {
    const widget = getRexMenuWidget()!;
    const before = widget.getBoundingClientRect();
    const handle = widget.querySelector<HTMLElement>(".dv-resize-handle-left")!;

    dragResizeHandle(handle, {
      clientX: before.left - 60,
      clientY: before.top + before.height / 2,
    });

    const after = widget.getBoundingClientRect();
    expect(after.width).toBeGreaterThan(before.width + 40);
    expect(Math.abs(after.right - before.right)).toBeLessThanOrEqual(1);
    expect(after.left).toBeGreaterThanOrEqual(getMapRect().left - 1);
  });

  it.each(["left", "right", "bottom", "top", "bottomleft", "topright"])(
    "cannot be resized past the map from the %s handle",
    (direction) => {
      const widget = getRexMenuWidget()!;
      const handle = widget.querySelector<HTMLElement>(`.dv-resize-handle-${direction}`)!;
      const widgetRect = widget.getBoundingClientRect();
      // Aim well beyond the viewport edge in the handle's direction.
      const target = {
        clientX: direction.includes("left")
          ? -500
          : direction.includes("right")
            ? 5000
            : widgetRect.left + widgetRect.width / 2,
        clientY: direction.includes("top")
          ? -500
          : direction.includes("bottom")
            ? 5000
            : widgetRect.top + widgetRect.height / 2,
      };

      dragResizeHandle(handle, target);

      const resizedRect = widget.getBoundingClientRect();
      const mapRect = getMapRect();
      expect(resizedRect.left).toBeGreaterThanOrEqual(mapRect.left - 1);
      expect(resizedRect.top).toBeGreaterThanOrEqual(mapRect.top - 1);
      expect(resizedRect.right).toBeLessThanOrEqual(mapRect.right + 1);
      expect(resizedRect.bottom).toBeLessThanOrEqual(mapRect.bottom + 1);
    }
  );
});
