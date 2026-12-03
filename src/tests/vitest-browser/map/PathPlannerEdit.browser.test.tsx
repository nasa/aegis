/**
 * Browser-mode drag test for Newton Path Planner points: mounts `PathPlannerLines` and
 * `InteractionManager` with the real path-planner thunks and drags the goal pin with real
 * pointer events, as a user would in Edit Points on Map, and adds a midpoint by dragging the
 * line.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { flushSync } from "react-dom";
import Map from "ol/Map";
import View from "ol/View";

import { MapContext } from "components/interface/map/MapProvider";
import { FeatureSourcesProvider } from "components/interface/map/FeatureSourcesProvider";
import { PathPlannerLines } from "components/interface/map/behaviors/PathPlannerLines";
import { InteractionManager } from "components/interface/map/behaviors/InteractionManager";
import { pathPlannerSlice } from "store/pathPlanner";
import { mapSlice, updateMapDirective } from "store/map";
import { interfaceSlice } from "store/interface";
import { measureSlice } from "store/measure";
import { assetSlice } from "store/asset";
import { poiSlice } from "store/poi";
import { stationSlice } from "store/station";
import { evaSlice } from "store/eva";
import { traverseSlice } from "store/traverse";
import { stopPathPlanner, thunkAddPathPlan } from "store/thunk/thunkPathPlanner";
import type * as UseDocSelectorModule from "utils/useDocSelector";
import { createReactHarness, type ReactHarness } from "./helpers/reactBrowserHarness";

vi.mock("components/interface/map/hooks/useCoordConverters", () => {
  const converters = {
    toMapCoord: (point: { lat: number; lng: number }) => [point.lng * 1000, point.lat * 1000],
    toAegisPoint: ([x, y]: number[]) => ({ lat: y / 1000, lng: x / 1000 }),
    projCode: "EPSG:3857",
  };
  return { useCoordConverters: () => converters, createCoordConverters: () => converters };
});

vi.mock("utils/useDocSelector", async (importOriginal) => {
  const actual = await importOriginal<typeof UseDocSelectorModule>();
  return {
    ...actual,
    useMissionDocSelector: (selector: (m: Partial<Mission>) => unknown) =>
      selector({ planet: "moon" }),
  };
});

const { postNewtonTraverses } = vi.hoisted(() => ({
  postNewtonTraverses: vi.fn(async (_missionId: number, traverses: unknown[]) =>
    traverses.map(() => ({ status: "error" as const, message: "Not configured", httpStatus: 400 }))
  ),
}));
vi.mock("http-client/newton", () => ({ postNewtonTraverses }));
const missionHandle = vi.hoisted(() => ({ doc: () => ({ id: 7, planet: "moon" }) }));
vi.mock("client/automergeDocHandles", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getMissionDocHandle: () => missionHandle,
}));

const PLAN: PathPlan = {
  uuid: "plan-1",
  createdAt: "2026-11-02T00:00:00Z",
  color: "#ff8c42",
  // Map coords [-100, 0] and [100, 0]: 100 px either side of the centre at resolution 1.
  points: [
    { lat: 0, lng: -0.1 },
    { lat: 0, lng: 0.1 },
  ],
  params: {},
  request: {
    status: "idle",
    inputSignature: null,
    traverseId: null,
    result: null,
    pathResult: null,
    error: null,
  },
};

type PartialPreloadedState = Parameters<typeof configureStore>[0]["preloadedState"];

function makeStore(plans: PathPlan[] = [PLAN]) {
  return configureStore({
    reducer: {
      pathPlanner: pathPlannerSlice.reducer,
      map: mapSlice.reducer,
      interface: interfaceSlice.reducer,
      measure: measureSlice.reducer,
      asset: assetSlice.reducer,
      poi: poiSlice.reducer,
      station: stationSlice.reducer,
      eva: evaSlice.reducer,
      traverse: traverseSlice.reducer,
    },
    preloadedState: {
      pathPlanner: {
        ...pathPlannerSlice.getInitialState(),
        plans,
        selectedPlanUuid: plans[0]?.uuid ?? null,
      },
      interface: { ...interfaceSlice.getInitialState(), bottomSectionSelectedLabel: "pathPlanner" },
      // New plans start at the same points as PLAN.
      map: { ...mapSlice.getInitialState(), measureInitialCoords: PLAN.points },
    } as PartialPreloadedState,
  });
}

let harness: ReactHarness;
let map: Map;
let mapContainer: HTMLDivElement;
let store: ReturnType<typeof makeStore>;

/** Sends a pointer event at a pixel offset from the map's top-left corner. */
function pointer(type: string, x: number, y: number, buttons: number) {
  const viewport = map.getViewport();
  const rect = viewport.getBoundingClientRect();
  const init: PointerEventInit = {
    bubbles: true,
    cancelable: true,
    clientX: rect.left + x,
    clientY: rect.top + y,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons,
  };
  const target = type === "pointerdown" ? viewport : document;
  target.dispatchEvent(new PointerEvent(type, init));
}

function renderMap(plans?: PathPlan[]) {
  store = makeStore(plans);
  harness.render(
    <Provider store={store}>
      <FeatureSourcesProvider>
        <MapContext.Provider value={{ map, mode: "editor" }}>
          <PathPlannerLines />
          <InteractionManager />
        </MapContext.Provider>
      </FeatureSourcesProvider>
    </Provider>
  );
  map.renderSync();
}

beforeEach(() => {
  vi.clearAllMocks();
  harness = createReactHarness();
  mapContainer = document.createElement("div");
  mapContainer.style.width = "400px";
  mapContainer.style.height = "300px";
  document.body.appendChild(mapContainer);
  map = new Map({
    target: mapContainer,
    controls: [],
    view: new View({ projection: "EPSG:3857", center: [0, 0], resolution: 1 }),
  });
});

afterEach(() => {
  stopPathPlanner();
  harness.unmount();
  map.setTarget(undefined);
  map.dispose();
  mapContainer.remove();
});

describe("Newton Path Planner point editing", () => {
  it("a new plan starts in Edit Points on Map, so its goal drags at once", async () => {
    renderMap([]);
    await store.dispatch(thunkAddPathPlan());
    const [plan] = store.getState().pathPlanner.plans;
    expect(store.getState().map.mapDirective).toEqual({
      uuid: plan.uuid,
      mapItemType: "pathPlan",
      mapAction: "editPolyline",
    });
    await vi.waitFor(() => expect(map.getTargetElement().style.cursor).toBe("crosshair"));
    map.renderSync();

    // The goal pin sits at pixel (300, 150).
    pointer("pointermove", 300, 150, 0);
    pointer("pointerdown", 300, 150, 1);
    for (let step = 1; step <= 5; step++) pointer("pointermove", 300, 150 - step * 10, 1);
    pointer("pointerup", 300, 100, 0);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const { points } = store.getState().pathPlanner.plans[0];
    expect(points[0]).toEqual(PLAN.points[0]);
    expect(points[1].lat).toBeCloseTo(0.05, 6);
    expect(store.getState().map.mapDirective?.mapAction).toBe("editPolyline");
  });

  it("dragging the goal pin moves the plan's goal and requests a path once, on release", async () => {
    renderMap();
    flushSync(() => {
      store.dispatch(
        updateMapDirective({ uuid: PLAN.uuid, mapItemType: "pathPlan", mapAction: "editPolyline" })
      );
    });
    map.renderSync();

    // The goal pin sits at pixel (300, 150).
    pointer("pointermove", 300, 150, 0);
    pointer("pointerdown", 300, 150, 1);
    for (let step = 1; step <= 5; step++) {
      pointer("pointermove", 300, 150 - step * 10, 1);
      // Past the 100 ms preview throttle, so each step updates the points.
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    expect(store.getState().pathPlanner.plans[0].points[1].lat).toBeCloseTo(0.05, 6);
    expect(postNewtonTraverses).not.toHaveBeenCalled();
    pointer("pointerup", 300, 100, 0);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const plan = store.getState().pathPlanner.plans[0];
    expect(plan.points).toHaveLength(2);
    expect(plan.points[0]).toEqual(PLAN.points[0]);
    expect(plan.points[1].lng).toBeCloseTo(0.1, 6);
    expect(plan.points[1].lat).toBeCloseTo(0.05, 6);
    expect(store.getState().map.mapDirective?.mapAction).toBe("editPolyline");
    expect(postNewtonTraverses).toHaveBeenCalledTimes(1);
    expect(postNewtonTraverses.mock.calls[0][1]).toEqual([
      { waypoints: plan.points, params: PLAN.params },
    ]);
  });

  it("dragging the middle of the line adds a midpoint, as in Measure", async () => {
    renderMap();
    flushSync(() => {
      store.dispatch(
        updateMapDirective({ uuid: PLAN.uuid, mapItemType: "pathPlan", mapAction: "editPolyline" })
      );
    });
    map.renderSync();

    // The line runs from pixel (100, 150) to (300, 150); grab it at the middle.
    pointer("pointermove", 200, 150, 0);
    pointer("pointerdown", 200, 150, 1);
    for (let step = 1; step <= 5; step++) pointer("pointermove", 200, 150 - step * 10, 1);
    pointer("pointerup", 200, 100, 0);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const { points } = store.getState().pathPlanner.plans[0];
    expect(points).toHaveLength(3);
    expect(points[0]).toEqual(PLAN.points[0]);
    expect(points[2]).toEqual(PLAN.points[1]);
    expect(points[1].lng).toBeCloseTo(0, 6);
    expect(points[1].lat).toBeCloseTo(0.05, 6);
  });
});
