/**
 * MapMenuProvider — context for map menu "eyeball menu" settings.
 *
 * Owns local state for all eyeball-menu toggles, persisted to
 * `AEGIS_Map_Menu_Settings` cookie. Provides both current values AND setters
 * so that `MapMenu` (the eyeball menu) and behavior components can read
 * and update display settings without prop drilling.
 *
 * Usage:
 *   MapMenuProvider > AegisMap > StationMarkers (reads via useMapMenu())
 *                                > MapOverlays (renders MapMenu via useMapMenuSetters())
 */

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useCookies } from "react-cookie";
import { getFixedGridSpacings } from "@bfeist/planetary-grid-reference/grid";
import { useMissionGridSystem } from "./hooks/useMissionGridSystem";

export interface MapMenuSettings {
  submenuStations: MapSubmenuStations;
  submenuPois: MapSubmenuMarkers;
  submenuActions: MapSubmenuMarkers;
  submenuPos: MapSubmenuPos;
  submenuAssets: MapSubmenuMarkers;
  showArrows: boolean;
  showBearings: boolean;
  showDistances: boolean;
  showScaleBar: boolean;
  showMouseLatLon: boolean;
  showSunEarth: boolean;
  gridSpacingMode: GridSpacingMode;
  gridLabelInterval: GridSpacingMode;
}

export interface MapMenuSetters {
  setSubmenuStations: Dispatch<SetStateAction<MapSubmenuStations>>;
  setSubmenuPois: Dispatch<SetStateAction<MapSubmenuMarkers>>;
  setSubmenuActions: Dispatch<SetStateAction<MapSubmenuMarkers>>;
  setSubmenuPos: Dispatch<SetStateAction<MapSubmenuPos>>;
  setSubmenuAssets: Dispatch<SetStateAction<MapSubmenuMarkers>>;
  setShowArrows: Dispatch<SetStateAction<boolean>>;
  setShowBearings: Dispatch<SetStateAction<boolean>>;
  setShowDistances: Dispatch<SetStateAction<boolean>>;
  setShowScaleBar: Dispatch<SetStateAction<boolean>>;
  setShowMouseLatLon: Dispatch<SetStateAction<boolean>>;
  setShowSunEarth: Dispatch<SetStateAction<boolean>>;
  setGridSpacingMode: Dispatch<SetStateAction<GridSpacingMode>>;
  setGridLabelInterval: Dispatch<SetStateAction<GridSpacingMode>>;
  /**
   * Applies the default position-source selection for `rexUuid`. A no-op when `rexUuid`
   * matches the REX the current selection was already defaulted/restored for — e.g. on a
   * same-REX refresh, where the cookie's saved selection should be kept instead.
   */
  applyDefaultSourceUuids: (rexUuid: string, sourceUuids: string[]) => void;
}

const DEFAULT_SETTINGS: MapMenuSettings = {
  submenuStations: { show: true, showLabels: false, showWalkbacks: true, showCircles: true },
  submenuPois: { show: true, showLabels: false },
  submenuActions: { show: true, showLabels: false },
  submenuPos: {
    show: true,
    showAllLabels: false,
    showLatestLabels: true,
    showPaths: true,
    showOldPaths: true,
    fadeOldPaths: true,
    showMarkers: true,
    showOldMarkers: true,
    fadeOldMarkers: true,
    sourceUuids: [],
    pathMode: "merged",
  },
  submenuAssets: { show: true, showLabels: true },
  showArrows: true,
  showBearings: true,
  showDistances: true,
  showScaleBar: true,
  showMouseLatLon: true,
  showSunEarth: false,
  gridSpacingMode: "auto",
  gridLabelInterval: "auto",
};

/** Whether `mode` is "auto" or one of the grid system's fixed spacings. */
function isOfferedGridSpacing(mode: GridSpacingMode, system: LgrsGridSystem | null): boolean {
  return (
    mode === "auto" ||
    ((system ? getFixedGridSpacings(system) : []) as readonly number[]).includes(mode)
  );
}

/**
 * Whether a saved spacing is "auto" or a whole number of metres. Which spacings apply depends
 * on the grid system, so a saved spacing is kept and checked against the system when read.
 */
function isGridSpacingMode(value: unknown): value is GridSpacingMode {
  return value === "auto" || (Number.isInteger(value) && (value as number) > 0);
}

/**
 * Fill every setting missing from the saved cookie (including fields inside the
 * submenu objects) with its default. Returns all defaults when there is no cookie.
 */
function mergeCookieWithDefaults(saved: Partial<MapMenuCookie> | undefined): MapMenuSettings {
  const merged = { ...DEFAULT_SETTINGS };
  if (!saved || typeof saved !== "object") return merged;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof MapMenuSettings)[]) {
    const savedValue = saved[key];
    if (savedValue === undefined || savedValue === null) continue;
    const defaultValue = DEFAULT_SETTINGS[key];
    if (typeof defaultValue === "object" && typeof savedValue === "object") {
      const mergedSubmenu: Record<string, unknown> = { ...defaultValue };
      for (const [field, value] of Object.entries(savedValue)) {
        if (field in defaultValue && value !== undefined && value !== null) {
          mergedSubmenu[field] = value;
        }
      }
      (merged as Record<string, unknown>)[key] = mergedSubmenu;
    } else if (key === "gridSpacingMode" || key === "gridLabelInterval") {
      if (isGridSpacingMode(savedValue)) merged[key] = savedValue;
    } else if (typeof savedValue === typeof defaultValue) {
      (merged as Record<string, unknown>)[key] = savedValue;
    }
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

const MapMenuContext = createContext<MapMenuSettings | null>(null);
const MapMenuSettersContext = createContext<MapMenuSetters | null>(null);

export function useMapMenuContext(): MapMenuSettings {
  const ctx = useContext(MapMenuContext);
  if (!ctx) throw new Error("useMapMenu must be used inside <MapMenuProvider>");
  return ctx;
}

export function useMapMenuSetters(): MapMenuSetters {
  const ctx = useContext(MapMenuSettersContext);
  if (!ctx) throw new Error("useMapMenuSetters must be used inside <MapMenuProvider>");
  return ctx;
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

interface MapMenuProviderProps {
  children: ReactNode;
}

export function MapMenuProvider({ children }: MapMenuProviderProps): JSX.Element {
  // --- Cookie persistence ---
  const [cookie, setCookie] = useCookies(["AEGIS_Map_Menu_Settings"]);
  const gridSystem = useMissionGridSystem();

  // Read the cookie once, during the first render, so every setting starts from the saved
  // value (or its default when missing). The persist effect below then writes the complete
  // settings back, creating the cookie or filling in any missing values.
  const [savedCookie] = useState<Partial<MapMenuCookie> | undefined>(
    () => cookie["AEGIS_Map_Menu_Settings"]
  );
  const [initialSettings] = useState(() => mergeCookieWithDefaults(savedCookie));

  // --- State ---
  const [submenuStations, setSubmenuStations] = useState<MapSubmenuStations>(
    initialSettings.submenuStations
  );
  const [submenuPois, setSubmenuPois] = useState<MapSubmenuMarkers>(initialSettings.submenuPois);
  const [submenuActions, setSubmenuActions] = useState<MapSubmenuMarkers>(
    initialSettings.submenuActions
  );
  const [submenuPos, setSubmenuPos] = useState<MapSubmenuPos>(initialSettings.submenuPos);
  const [submenuAssets, setSubmenuAssets] = useState<MapSubmenuMarkers>(
    initialSettings.submenuAssets
  );
  const [showArrows, setShowArrows] = useState(initialSettings.showArrows);
  const [showBearings, setShowBearings] = useState(initialSettings.showBearings);
  const [showDistances, setShowDistances] = useState(initialSettings.showDistances);
  const [showScaleBar, setShowScaleBar] = useState(initialSettings.showScaleBar);
  const [showMouseLatLon, setShowMouseLatLon] = useState(initialSettings.showMouseLatLon);
  const [showSunEarth, setShowSunEarth] = useState(initialSettings.showSunEarth);
  const [gridSpacingMode, setGridSpacingMode] = useState<GridSpacingMode>(
    initialSettings.gridSpacingMode
  );
  const [gridLabelInterval, setGridLabelInterval] = useState<GridSpacingMode>(
    initialSettings.gridLabelInterval
  );

  // Only the grid system's fixed spacings apply (MGRS offers 10 km, ACC and the Moon do not).
  // Any other spacing reads as auto and returns when a system that offers it is active.
  const activeGridSpacingMode = isOfferedGridSpacing(gridSpacingMode, gridSystem)
    ? gridSpacingMode
    : "auto";
  const activeGridLabelInterval = isOfferedGridSpacing(gridLabelInterval, gridSystem)
    ? gridLabelInterval
    : "auto";

  // The default source selection depends on the REX's source uuids, so it can't be part of
  // DEFAULT_SETTINGS. Tracks which REX the current `submenuPos.sourceUuids` selection belongs
  // to (restored from the cookie, or last defaulted for) so a same-REX refresh keeps the saved
  // selection while switching REXes re-applies the Task + Crew default.
  const sourceUuidsRexUuidRef = useRef<string | null>(savedCookie?.sourceUuidsRexUuid ?? null);
  const applyDefaultSourceUuids = useCallback((rexUuid: string, sourceUuids: string[]) => {
    if (sourceUuidsRexUuidRef.current === rexUuid) return;
    sourceUuidsRexUuidRef.current = rexUuid;
    setSubmenuPos((current) => ({ ...current, sourceUuids }));
  }, []);

  // Persist to cookie on change
  useEffect(() => {
    setCookie(
      "AEGIS_Map_Menu_Settings",
      JSON.stringify({
        submenuPois,
        submenuStations,
        submenuActions,
        submenuPos,
        submenuAssets,
        showArrows,
        showBearings,
        showDistances,
        showSunEarth,
        showScaleBar,
        showMouseLatLon,
        gridSpacingMode,
        gridLabelInterval,
        // Updated synchronously by applyDefaultSourceUuids before submenuPos changes, so this
        // effect (which depends on submenuPos) always sees the ref's latest value.
        sourceUuidsRexUuid: sourceUuidsRexUuidRef.current,
      } satisfies MapMenuCookie),
      // maxAge (1 year, in seconds) makes this a persistent cookie — without an
      // expiry it defaults to a session cookie and is dropped when the browser closes.
      { path: "/", maxAge: 60 * 60 * 24 * 365 }
    );
  }, [
    setCookie,
    submenuPois,
    submenuStations,
    submenuActions,
    submenuPos,
    submenuAssets,
    showArrows,
    showBearings,
    showDistances,
    showSunEarth,
    showScaleBar,
    showMouseLatLon,
    gridSpacingMode,
    gridLabelInterval,
  ]);

  // --- Context values ---
  const settings: MapMenuSettings = useMemo(
    () => ({
      submenuStations,
      submenuPois,
      submenuActions,
      submenuPos,
      submenuAssets,
      showArrows,
      showBearings,
      showDistances,
      showScaleBar,
      showMouseLatLon,
      showSunEarth,
      gridSpacingMode: activeGridSpacingMode,
      gridLabelInterval: activeGridLabelInterval,
    }),
    [
      submenuStations,
      submenuPois,
      submenuActions,
      submenuPos,
      submenuAssets,
      showArrows,
      showBearings,
      showDistances,
      showScaleBar,
      showMouseLatLon,
      showSunEarth,
      activeGridSpacingMode,
      activeGridLabelInterval,
    ]
  );

  const setters: MapMenuSetters = useMemo(
    () => ({
      setSubmenuStations,
      setSubmenuPois,
      setSubmenuActions,
      setSubmenuPos,
      setSubmenuAssets,
      setShowArrows,
      setShowBearings,
      setShowDistances,
      setShowScaleBar,
      setShowMouseLatLon,
      setShowSunEarth,
      setGridSpacingMode,
      setGridLabelInterval,
      applyDefaultSourceUuids,
    }),
    // State setters from useState and the empty-deps callback are stable references
    [applyDefaultSourceUuids]
  );

  return (
    <MapMenuContext.Provider value={settings}>
      <MapMenuSettersContext.Provider value={setters}>{children}</MapMenuSettersContext.Provider>
    </MapMenuContext.Provider>
  );
}

const noOp = (): void => undefined;

/** Setters for `FixedMapMenuProvider`, which ignores every change. */
const NO_OP_MAP_MENU_SETTERS: MapMenuSetters = {
  setSubmenuStations: noOp,
  setSubmenuPois: noOp,
  setSubmenuActions: noOp,
  setSubmenuPos: noOp,
  setSubmenuAssets: noOp,
  setShowArrows: noOp,
  setShowBearings: noOp,
  setShowDistances: noOp,
  setShowScaleBar: noOp,
  setShowMouseLatLon: noOp,
  setShowSunEarth: noOp,
  setGridSpacingMode: noOp,
  setGridLabelInterval: noOp,
  applyDefaultSourceUuids: noOp,
};

/**
 * Display settings for a map without an eyeball menu, such as the Assets report map. Values are
 * fixed: no cookie is read or written, and the setters do nothing.
 */
export function FixedMapMenuProvider({
  settings,
  children,
}: {
  settings: MapMenuSettings;
  children: ReactNode;
}): JSX.Element {
  return (
    <MapMenuContext.Provider value={settings}>
      <MapMenuSettersContext.Provider value={NO_OP_MAP_MENU_SETTERS}>
        {children}
      </MapMenuSettersContext.Provider>
    </MapMenuContext.Provider>
  );
}
