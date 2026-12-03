/**
 * Mode configuration — visual/behavioral parameters per MapMode.
 *
 * Instead of duplicating rendering code, behavior components read numeric
 * parameters (icon sizes, line weights, tooltip opacity, etc.) from this
 * config. The rendering algorithm is the same; only the numbers differ.
 *
 */

// ---------------------------------------------------------------------------
// Config shape
// ---------------------------------------------------------------------------

/**
 * Label parameters for GIS data sublayers (GeoJSON / PMTiles), applied by the
 * layer factory and the gazetteer label style. Split out because those modules
 * take it directly — they are pure and have no `MapMode` of their own.
 */
export interface DataLayerConfig {
  /**
   * When false, no data-layer label is drawn at all — gazetteer place names,
   * feature label anchors, and the inline feature labels alike. Off on the minimap,
   * where they cover more of the map than they inform.
   */
  labelsEnabled: boolean;
  /** Font size (px) for draggable gazetteer / feature place-name labels. */
  gazetteerFontSize: number;
  /** Font size (px) for inline feature labels (contour elevations, point types). */
  featureFontSize: number;
}

export interface ModeConfig {
  mode: MapMode;

  /** Map-level */
  map: {
    interactive: boolean;
    showZoomControls: boolean;
    showMouseCoords: boolean;
  };

  /** Lander */
  lander: {
    iconSize: number;
    clickable: boolean;
    draggable: boolean;
  };

  /** Station markers */
  station: {
    iconSize: number;
    tooltipPermanent: boolean;
    tooltipOpacity: number;
    clickable: boolean;
    draggable: boolean;
    hoverable: boolean;
    zIndexOffset: number;
    /**
     * When true, show ONLY the running REX EVA's stations, ignoring the eyeball
     * menu / as-planned / folder logic. Used by the minimap so it stays scoped
     * to the active EVA rather than mirroring every station on the big map.
     */
    limitToRunningEva: boolean;
  };

  /**
   * Asset markers, their name labels (MarkerLabels), and their uncertainty
   * circles. The label boxes share the style of other marker labels; these
   * knobs restyle the asset boxes per mode.
   */
  asset: {
    /** Whether this mode draws assets at all (markers + uncertainty circles). */
    show: boolean;
    /**
     * Whether placed assets hidden by their own or their folder's visibility flag are still
     * drawn. Only the Assets report map sets it, since the report lists every placed asset.
     */
    includeHidden: boolean;
    iconSize: number;
    clickable: boolean;
    hoverable: boolean;
    /** Whether this mode draws asset name labels at all. */
    labelsEnabled: boolean;
    /** Font size (px) for asset label text. */
    labelFontSize: number;
    /** CSS font-weight for asset label text ("normal", "bold", "600", ...). */
    labelFontWeight: string;
    /** Label text color inside the box. */
    labelTextColor: string;
    /** Rounded-rect background color behind the text. */
    labelBgColor: string;
  };

  /** Proximity circles */
  circle: {
    /** Minimum stroke width (px) for proximity circles, regardless of data `weight`. */
    minWidth: number;
    /** Font size (px) for circle labels, matching other labels at this mode's scale. */
    labelFontSize: number;
  };

  /** Traverse lines */
  traverse: {
    weight: number;
    selectedWeight: number;
    arrowSize: number;
    arrowRepeat: number;
    clickable: boolean;
    tooltipOpacity: number;
    showBearings: boolean;
    showDistances: boolean;
    bearingLabelFontSize: number;
    bearingLabelColor: string;
    distanceLabelFontSize: number;
    distanceLabelColor: string;
  };

  /** Marker labels */
  markerLabel: {
    fontSize: number;
    /** Stroke width (px) of the dashed connector line from label to marker. */
    connectorWidth: number;
  };

  /** POS entries */
  pos: {
    evIconSize: number;
    colorBarOffset: number;
    showOldMarkers: boolean;
    tooltipPermanent: boolean;
    tooltipOpacity: number;
    /**
     * Stroke width (px) for drawn POS path polylines, or `false` to disable
     * path drawing entirely for this mode.
     */
    drawPathWeight: number | false;
  };

  /** Grid labels */
  grid: {
    labelsEnabled: boolean;
    /**
     * Draw the grid and its labels even when the selected preset hides them (or no preset is
     * selected); the preset's grid style still applies. Only the Assets report map sets it.
     */
    alwaysVisible: boolean;
    /** Font size (px) for grid coordinate labels. */
    labelFontSize: number;
  };

  /** Scale bar overlay */
  scaleBar: ScaleBarConfig;

  /** GIS data sublayer labels */
  dataLayer: DataLayerConfig;
}

/** Astronaut SVG used for "EV*" POS markers and the timeline astronaut, in every mode. */
export const EV_ICON_SRC = "/images/astronaut_outline.svg";

// ---------------------------------------------------------------------------
// Configs per mode
// ---------------------------------------------------------------------------

const EDITOR_CONFIG: ModeConfig = {
  mode: "editor",
  map: {
    interactive: true,
    showZoomControls: true,
    showMouseCoords: true,
  },
  lander: {
    iconSize: 30,
    clickable: true,
    draggable: false,
  },
  station: {
    iconSize: 20,
    tooltipPermanent: true,
    tooltipOpacity: 1,
    clickable: true,
    draggable: true,
    hoverable: true,
    zIndexOffset: 2000,
    limitToRunningEva: false,
  },
  asset: {
    show: true,
    includeHidden: false,
    iconSize: 20,
    clickable: true,
    hoverable: true,
    labelsEnabled: true,
    labelFontSize: 13,
    labelFontWeight: "normal",
    labelTextColor: "rgba(255,236,170,0.95)",
    labelBgColor: "rgba(0,0,0,0.5)",
  },
  circle: {
    minWidth: 1.5,
    labelFontSize: 14,
  },
  traverse: {
    weight: 3,
    selectedWeight: 6,
    arrowSize: 15,
    arrowRepeat: 50,
    clickable: true,
    tooltipOpacity: 1,
    showBearings: true,
    showDistances: true,
    bearingLabelFontSize: 11,
    bearingLabelColor: "#ffcc00",
    distanceLabelFontSize: 12,
    distanceLabelColor: "#ffffff",
  },
  markerLabel: {
    fontSize: 14,
    connectorWidth: 1.5,
  },
  pos: {
    evIconSize: 20,
    colorBarOffset: 8,
    showOldMarkers: true,
    tooltipPermanent: true,
    tooltipOpacity: 1,
    drawPathWeight: 2,
  },
  grid: {
    labelsEnabled: true,
    alwaysVisible: false,
    labelFontSize: 12,
  },
  scaleBar: {
    fontScale: 1,
    barHeight: 5,
    showTickLabels: true,
  },
  dataLayer: {
    labelsEnabled: true,
    gazetteerFontSize: 13,
    featureFontSize: 12,
  },
};

const DASHBOARD_CONFIG: ModeConfig = {
  mode: "dashboard",
  map: {
    interactive: true,
    showZoomControls: false,
    showMouseCoords: false,
  },
  lander: {
    iconSize: 39,
    clickable: false,
    draggable: false,
  },
  station: {
    iconSize: 34,
    tooltipPermanent: true,
    tooltipOpacity: 0.65,
    clickable: false,
    draggable: false,
    hoverable: false,
    zIndexOffset: 0,
    limitToRunningEva: false,
  },
  asset: {
    show: true,
    includeHidden: false,
    iconSize: 34,
    clickable: false,
    hoverable: false,
    labelsEnabled: true,
    labelFontSize: 20,
    labelFontWeight: "normal",
    labelTextColor: "rgba(255,236,170,0.95)",
    labelBgColor: "rgba(0,0,0,0.5)",
  },
  circle: {
    minWidth: 3,
    labelFontSize: 20,
  },
  traverse: {
    weight: 8,
    selectedWeight: 0,
    arrowSize: 25,
    arrowRepeat: 140,
    clickable: false,
    tooltipOpacity: 0.65,
    showBearings: true,
    showDistances: true,
    bearingLabelFontSize: 18,
    bearingLabelColor: "#ffcc00",
    distanceLabelFontSize: 20,
    distanceLabelColor: "#ffffff",
  },
  markerLabel: {
    fontSize: 20,
    connectorWidth: 3,
  },
  pos: {
    evIconSize: 40,
    colorBarOffset: 8,
    showOldMarkers: true,
    tooltipPermanent: true,
    tooltipOpacity: 0.65,
    drawPathWeight: 5,
  },
  grid: {
    labelsEnabled: true,
    alwaysVisible: false,
    labelFontSize: 18,
  },
  scaleBar: {
    fontScale: 2,
    barHeight: 8,
    showTickLabels: false,
  },
  dataLayer: {
    labelsEnabled: true,
    gazetteerFontSize: 20,
    featureFontSize: 18,
  },
};

const MINIMAP_CONFIG: ModeConfig = {
  mode: "minimap",
  map: {
    interactive: false,
    showZoomControls: false,
    showMouseCoords: false,
  },
  lander: {
    iconSize: 25,
    clickable: false,
    draggable: false,
  },
  station: {
    iconSize: 20,
    tooltipPermanent: false,
    tooltipOpacity: 1,
    clickable: false,
    draggable: false,
    hoverable: false,
    zIndexOffset: 0,
    limitToRunningEva: true,
  },
  asset: {
    show: false,
    includeHidden: false,
    iconSize: 20,
    clickable: false,
    hoverable: false,
    labelsEnabled: false,
    labelFontSize: 12,
    labelFontWeight: "normal",
    labelTextColor: "rgba(255,236,170,0.95)",
    labelBgColor: "rgba(0,0,0,0.5)",
  },
  circle: {
    minWidth: 1.5,
    labelFontSize: 12,
  },
  traverse: {
    weight: 5,
    selectedWeight: 0,
    arrowSize: 15,
    arrowRepeat: 50,
    clickable: false,
    tooltipOpacity: 0,
    showBearings: false,
    showDistances: false,
    bearingLabelFontSize: 11,
    bearingLabelColor: "#ffcc00",
    distanceLabelFontSize: 12,
    distanceLabelColor: "#ffffff",
  },
  markerLabel: {
    fontSize: 12,
    connectorWidth: 1.5,
  },
  pos: {
    evIconSize: 20,
    colorBarOffset: 6,
    showOldMarkers: false,
    tooltipPermanent: false,
    tooltipOpacity: 0,
    drawPathWeight: false,
  },
  grid: {
    labelsEnabled: false,
    alwaysVisible: false,
    labelFontSize: 11,
  },
  scaleBar: {
    fontScale: 2,
    barHeight: 8,
    showTickLabels: false,
  },
  dataLayer: {
    labelsEnabled: false,
    gazetteerFontSize: 11,
    featureFontSize: 11,
  },
};

/**
 * Offscreen map captured as a static image by the Assets report. Non-interactive; only the
 * preset's data layers, the grid, and assets (markers, radii, labels) are mounted on it.
 * Sizes sit between the editor and the dashboard so labels stay legible on a printed page.
 */
const REPORT_CONFIG: ModeConfig = {
  mode: "report",
  map: {
    interactive: false,
    showZoomControls: false,
    showMouseCoords: false,
  },
  lander: {
    iconSize: 30,
    clickable: false,
    draggable: false,
  },
  station: {
    iconSize: 20,
    tooltipPermanent: true,
    tooltipOpacity: 1,
    clickable: false,
    draggable: false,
    hoverable: false,
    zIndexOffset: 0,
    limitToRunningEva: false,
  },
  asset: {
    show: true,
    includeHidden: true,
    iconSize: 28,
    clickable: false,
    hoverable: false,
    labelsEnabled: true,
    labelFontSize: 18,
    labelFontWeight: "normal",
    labelTextColor: "rgba(255,236,170,0.95)",
    labelBgColor: "rgba(0,0,0,0.6)",
  },
  circle: {
    minWidth: 2,
    labelFontSize: 16,
  },
  traverse: {
    weight: 3,
    selectedWeight: 0,
    arrowSize: 15,
    arrowRepeat: 50,
    clickable: false,
    tooltipOpacity: 0,
    showBearings: false,
    showDistances: false,
    bearingLabelFontSize: 11,
    bearingLabelColor: "#ffcc00",
    distanceLabelFontSize: 12,
    distanceLabelColor: "#ffffff",
  },
  markerLabel: {
    fontSize: 18,
    connectorWidth: 2,
  },
  pos: {
    evIconSize: 20,
    colorBarOffset: 8,
    showOldMarkers: false,
    tooltipPermanent: false,
    tooltipOpacity: 0,
    drawPathWeight: false,
  },
  grid: {
    labelsEnabled: true,
    alwaysVisible: true,
    labelFontSize: 16,
  },
  scaleBar: {
    fontScale: 1.5,
    barHeight: 6,
    showTickLabels: true,
  },
  dataLayer: {
    labelsEnabled: true,
    gazetteerFontSize: 16,
    featureFontSize: 14,
  },
};

export const MODE_CONFIGS: Record<MapMode, ModeConfig> = {
  editor: EDITOR_CONFIG,
  dashboard: DASHBOARD_CONFIG,
  minimap: MINIMAP_CONFIG,
  report: REPORT_CONFIG,
};
