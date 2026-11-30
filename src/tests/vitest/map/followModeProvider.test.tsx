/* eslint-disable react-hooks/globals -- Probe components intentionally write
 *  to outer-scope variables so test assertions can read what the hook returned. */

/**
 * Unit tests for `FollowModeProvider` — per-item follow options derived from the
 * running REX's pos types plus the follow state the user has toggled.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  FollowModeProvider,
  useFollowModeContext,
  useFollowModeSetters,
  type FollowModeSetters,
} from "components/interface/map/FollowModeProvider";

// Mutable doc state — tests set rexes directly.
const docState: Partial<Mission> = {};

vi.mock("utils/useDocSelector", () => ({
  useMissionDocSelector: <TSel,>(selector: (doc: unknown) => TSel): TSel =>
    selector(docState as Mission),
  useDocSelector: (): undefined => undefined,
}));

function setRunningRexPosTypes(posTypes: { uuid: string; name: string }[]) {
  docState.rexes = {
    "rex-1": { uuid: "rex-1", isRunning: true, posTypes } as unknown as Rex,
  };
}

let capturedOptions: MapFollowOptions;
let capturedSetters: FollowModeSetters;

function Probe(): null {
  capturedOptions = useFollowModeContext().followModeOptions;
  capturedSetters = useFollowModeSetters();
  return null;
}

let container: HTMLDivElement;
let root: Root;

function render() {
  act(() =>
    root.render(
      <FollowModeProvider>
        <Probe />
      </FollowModeProvider>
    )
  );
}

beforeEach(() => {
  for (const key of Object.keys(docState)) {
    delete (docState as Record<string, unknown>)[key];
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("FollowModeProvider", () => {
  it("follows stations, traverses, EV1 and EV2 by default", () => {
    setRunningRexPosTypes([
      { uuid: "pt-ev1", name: "EV1" },
      { uuid: "pt-ev2", name: "EV2" },
      { uuid: "pt-rover", name: "Rover" },
    ]);
    render();

    expect(capturedOptions).toEqual({
      stations: { follow: true, name: "Stations" },
      traverses: { follow: true, name: "Traverses" },
      "pt-ev1": { follow: true, name: "EV1" },
      "pt-ev2": { follow: true, name: "EV2" },
      "pt-rover": { follow: false, name: "Rover" },
    });
  });

  it("keeps toggled follow state when the running REX's pos types change", () => {
    setRunningRexPosTypes([
      { uuid: "pt-ev1", name: "EV1" },
      { uuid: "pt-rover", name: "Rover" },
    ]);
    render();

    act(() =>
      capturedSetters.setFollowModeOptions({
        ...capturedOptions,
        stations: { ...capturedOptions.stations, follow: false },
        "pt-ev1": { ...capturedOptions["pt-ev1"], follow: false },
        "pt-rover": { ...capturedOptions["pt-rover"], follow: true },
      })
    );

    // Rename EV1, drop Rover, and add EV2
    setRunningRexPosTypes([
      { uuid: "pt-ev1", name: "EV1 renamed" },
      { uuid: "pt-ev2", name: "EV2" },
    ]);
    render();

    expect(capturedOptions).toEqual({
      stations: { follow: false, name: "Stations" },
      traverses: { follow: true, name: "Traverses" },
      "pt-ev1": { follow: false, name: "EV1 renamed" },
      "pt-ev2": { follow: true, name: "EV2" },
    });
  });

  it("has only stations and traverses when no REX is running", () => {
    render();

    expect(Object.keys(capturedOptions)).toEqual(["stations", "traverses"]);
  });
});
