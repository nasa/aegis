/**
 * AegisMapReport — offscreen OL map that the Assets report captures as a static image.
 *
 * Draws only the selected preset's data layers, the grid, and every placed asset (markers,
 * uncertainty radii, and name labels), including assets hidden by a visibility flag. Stations,
 * POIs, traverses, actions, crew positions, and the lander are never mounted.
 *
 * Self-wraps its own `FeatureSourcesProvider`, so it never touches the editor's shared sources,
 * and a `FixedMapMenuProvider`, so it neither reads nor writes the eyeball-menu cookie.
 *
 * The map is portaled to `document.body` at a fixed size outside the viewport, so the image
 * does not depend on the size of the pane that shows it. It fits the view to the placed assets,
 * waits until the map has finished loading, and composites every layer canvas into one JPEG.
 * Any later change that re-renders the map (an asset edit, a preset switch) produces a new
 * capture.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { boundingExtent, buffer as bufferExtent, extend as extendExtent } from "ol/extent";
import type { Extent } from "ol/extent";

import { AegisMap } from "./AegisMap";
import { useMapContext } from "./MapProvider";
import { FeatureSourcesProvider } from "./FeatureSourcesProvider";
import { FixedMapMenuProvider, type MapMenuSettings } from "./MapMenuProvider";
import { TileLayers } from "./behaviors/TileLayers";
import { Grid } from "./behaviors/Grid";
import { AssetUncertainty } from "./behaviors/AssetUncertainty";
import { AssetMarkers, useVisibleMapAssets } from "./behaviors/AssetMarkers";
import { MarkerLabels } from "./behaviors/MarkerLabels";
import { useCoordConverters } from "./hooks/useCoordConverters";
import { getGroundMetersPerPixel, getScaleBarLayout } from "./utils/mapScale";
import { MODE_CONFIGS } from "./utils/modeConfig";

/** CSS pixel size of the offscreen report map and therefore of the captured image. */
export const REPORT_MAP_WIDTH = 1600;
export const REPORT_MAP_HEIGHT = 1000;

/** How long the map must stay loaded with no new load before it is captured. */
const CAPTURE_QUIET_MILLISECONDS = 600;
/** Capture anyway after this long, so a tile that never answers cannot block the report. */
const CAPTURE_FALLBACK_MILLISECONDS = 20_000;
/** Pixels kept between the outermost asset (or its radius) and the image edge. */
const FIT_PADDING_PIXELS = 120;
/** Half-width, in map units, of the area fitted around an asset without a radius. */
const MINIMUM_FIT_BUFFER_MAP_UNITS = 1;
/**
 * Closest zoom, as ground meters per CSS pixel: the image is at least 160 m across, so a single
 * asset or a tight cluster still shows its surroundings.
 */
const MINIMUM_GROUND_METERS_PER_PIXEL = 0.1;
const JPEG_QUALITY = 0.92;

/** Only assets and their labels are on; every other marker type and its labels are off. */
const REPORT_MENU_SETTINGS: MapMenuSettings = {
  submenuStations: { show: false, showLabels: false, showWalkbacks: false, showCircles: false },
  submenuPois: { show: false, showLabels: false },
  submenuActions: { show: false, showLabels: false },
  submenuPos: {
    show: false,
    showAllLabels: false,
    showLatestLabels: false,
    showPaths: false,
    showOldPaths: false,
    fadeOldPaths: false,
    showMarkers: false,
    showOldMarkers: false,
    fadeOldMarkers: false,
    sourceUuids: [],
    pathMode: "merged",
  },
  submenuAssets: { show: true, showLabels: true },
  showArrows: false,
  showBearings: false,
  showDistances: false,
  showScaleBar: true,
  showMouseLatLon: false,
  showSunEarth: false,
  gridSpacingMode: "auto",
  gridLabelInterval: "auto",
};

/** Off-viewport container; it still has layout size, so OpenLayers renders into it. */
const OFFSCREEN_STYLE = {
  position: "fixed",
  left: -100_000,
  top: 0,
  width: REPORT_MAP_WIDTH,
  height: REPORT_MAP_HEIGHT,
  pointerEvents: "none",
} as const;

/** Result of one report map capture. */
export type ReportMapCapture =
  | {
      status: "captured";
      /** JPEG data URL of the composited map. */
      dataUrl: string;
      width: number;
      height: number;
      /** False when the fallback timer fired before every layer finished loading. */
      complete: boolean;
    }
  | { status: "error"; message: string };

export function AegisMapReport({
  onCapture,
  refreshKey,
}: {
  onCapture: (capture: ReportMapCapture) => void;
  /** Changes whenever the caller's map inputs change, forcing a render and a new capture. */
  refreshKey: string;
}): JSX.Element {
  return createPortal(
    <div style={OFFSCREEN_STYLE} aria-hidden="true" data-testid="assets-report-offscreen-map">
      <FeatureSourcesProvider>
        <FixedMapMenuProvider settings={REPORT_MENU_SETTINGS}>
          <AegisMap mode="report">
            <TileLayers />
            <Grid />
            <AssetUncertainty />
            <AssetMarkers />
            <MarkerLabels />
            <ReportMapFitAndCapture onCapture={onCapture} refreshKey={refreshKey} />
          </AegisMap>
        </FixedMapMenuProvider>
      </FeatureSourcesProvider>
    </div>,
    document.body
  );
}

/**
 * Fits the view to every placed asset, then captures the map each time it finishes rendering
 * and stays loaded for `CAPTURE_QUIET_MILLISECONDS`.
 */
function ReportMapFitAndCapture({
  onCapture,
  refreshKey,
}: {
  onCapture: (capture: ReportMapCapture) => void;
  refreshKey: string;
}): null {
  const { map, planetRadius } = useMapContext();
  const { toMapCoord } = useCoordConverters();
  const placedAssets = useVisibleMapAssets();
  const onCaptureRef = useRef(onCapture);
  useEffect(() => {
    onCaptureRef.current = onCapture;
  }, [onCapture]);

  // --- Fit the view to the assets and their uncertainty radii ---
  useEffect(() => {
    if (placedAssets.length === 0) return;
    let extent: Extent | null = null;
    for (const asset of placedAssets) {
      const center = toMapCoord(asset.location);
      const assetExtent = bufferExtent(
        boundingExtent([center]),
        Math.max(asset.uncertaintyMeters, MINIMUM_FIT_BUFFER_MAP_UNITS)
      );
      extent = extent ? extendExtent(extent, assetExtent) : assetExtent;
    }
    if (!extent) return;
    const view = map.getView();
    view.fit(extent, {
      size: [REPORT_MAP_WIDTH, REPORT_MAP_HEIGHT],
      padding: [FIT_PADDING_PIXELS, FIT_PADDING_PIXELS, FIT_PADDING_PIXELS, FIT_PADDING_PIXELS],
    });
    // Measured on the ground rather than as a zoom level, so it holds in every projection.
    const groundMetersPerPixel = getGroundMetersPerPixel(view, planetRadius);
    const resolution = view.getResolution();
    if (
      resolution &&
      groundMetersPerPixel > 0 &&
      groundMetersPerPixel < MINIMUM_GROUND_METERS_PER_PIXEL
    ) {
      view.setResolution(resolution * (MINIMUM_GROUND_METERS_PER_PIXEL / groundMetersPerPixel));
    }
  }, [map, placedAssets, toMapCoord, planetRadius]);

  // A change that alters nothing on the canvas still needs a capture to end the caller's
  // "updating" state.
  useEffect(() => {
    map.render();
  }, [map, refreshKey]);

  // --- Capture after the map finishes loading ---
  useEffect(() => {
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let hasCaptured = false;
    const fallbackTimer = setTimeout(() => {
      if (!hasCaptured) capture(false);
    }, CAPTURE_FALLBACK_MILLISECONDS);
    // The capture's own synchronous render produces one more `rendercomplete`, which must not
    // schedule another capture.
    let ignoreNextRenderComplete = false;

    const capture = (complete: boolean) => {
      clearTimeout(quietTimer);
      clearTimeout(fallbackTimer);
      // WebGL (COG) canvases are only readable in the task that drew them, so composite inside
      // `postcompose` of a synchronous render rather than from a later timer.
      map.once("postcompose", () => {
        hasCaptured = true;
        onCaptureRef.current(compositeMapCanvases(complete));
      });
      ignoreNextRenderComplete = true;
      map.renderSync();
    };

    const compositeMapCanvases = (complete: boolean): ReportMapCapture => {
      const size = map.getSize() ?? [REPORT_MAP_WIDTH, REPORT_MAP_HEIGHT];
      const pixelRatio = window.devicePixelRatio || 1;
      const output = document.createElement("canvas");
      output.width = Math.round(size[0] * pixelRatio);
      output.height = Math.round(size[1] * pixelRatio);
      const context = output.getContext("2d");
      if (!context) return { status: "error", message: "The browser could not create a canvas." };
      context.fillStyle = "#000000";
      context.fillRect(0, 0, output.width, output.height);

      // Every OL layer draws to a canvas; copy each one with its opacity and CSS transform.
      const layerCanvases = map
        .getViewport()
        .querySelectorAll<HTMLCanvasElement>(".ol-layer canvas, canvas.ol-layer");
      for (const canvas of layerCanvases) {
        if (canvas.width === 0 || canvas.height === 0) continue;
        const parent = canvas.parentElement;
        const opacity = parent?.style.opacity || canvas.style.opacity;
        context.globalAlpha = opacity === "" || opacity === undefined ? 1 : Number(opacity);
        const transformMatch = canvas.style.transform.match(/^matrix\(([^(]*)\)$/);
        const matrix = transformMatch
          ? transformMatch[1].split(",").map(Number)
          : [
              parseFloat(canvas.style.width) / canvas.width,
              0,
              0,
              parseFloat(canvas.style.height) / canvas.height,
              0,
              0,
            ];
        context.setTransform(
          matrix[0] * pixelRatio,
          matrix[1] * pixelRatio,
          matrix[2] * pixelRatio,
          matrix[3] * pixelRatio,
          matrix[4] * pixelRatio,
          matrix[5] * pixelRatio
        );
        const backgroundColor = parent?.style.backgroundColor;
        if (backgroundColor) {
          context.fillStyle = backgroundColor;
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(canvas, 0, 0);
      }
      context.globalAlpha = 1;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      drawScaleBar(context, getGroundMetersPerPixel(map.getView(), planetRadius), size[1]);

      try {
        return {
          status: "captured",
          dataUrl: output.toDataURL("image/jpeg", JPEG_QUALITY),
          width: size[0],
          height: size[1],
          complete,
        };
      } catch {
        // A tile served without CORS headers taints the canvas and blocks export.
        return {
          status: "error",
          message:
            "The map image could not be created because a map layer's server does not allow it to be exported.",
        };
      }
    };

    const onRenderComplete = () => {
      if (ignoreNextRenderComplete) {
        ignoreNextRenderComplete = false;
        return;
      }
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => capture(true), CAPTURE_QUIET_MILLISECONDS);
    };
    const onLoadStart = () => clearTimeout(quietTimer);

    map.on("rendercomplete", onRenderComplete);
    map.on("loadstart", onLoadStart);
    map.render();
    return () => {
      clearTimeout(quietTimer);
      clearTimeout(fallbackTimer);
      map.un("rendercomplete", onRenderComplete);
      map.un("loadstart", onLoadStart);
    };
  }, [map, planetRadius]);

  return null;
}

/** Draws a labeled scale bar in the bottom-left corner, in CSS pixel coordinates. */
function drawScaleBar(
  context: CanvasRenderingContext2D,
  metersPerPixel: number,
  mapHeight: number
): void {
  const { fontScale, barHeight } = MODE_CONFIGS.report.scaleBar;
  const layout = getScaleBarLayout(metersPerPixel, { fontScale, showTickLabels: false });
  if (!layout) return;
  const fontSize = Math.round(12 * fontScale);
  const margin = 16;
  const padding = 8;
  const label = `${layout.ticks[layout.ticks.length - 1]} ${layout.symbol}`;
  context.font = `${fontSize}px sans-serif`;
  const boxWidth = Math.max(layout.width, context.measureText(label).width) + padding * 2;
  const boxHeight = fontSize + barHeight + padding * 3;
  const boxLeft = margin;
  const boxTop = mapHeight - margin - boxHeight;

  context.fillStyle = "rgba(0,0,0,0.6)";
  context.fillRect(boxLeft, boxTop, boxWidth, boxHeight);

  // Alternate white and black segments, matching the on-screen scale bar.
  const segments = layout.ticks.length - 1;
  const segmentWidth = layout.width / segments;
  const barTop = boxTop + padding * 2 + fontSize;
  for (let index = 0; index < segments; index++) {
    context.fillStyle = index % 2 === 0 ? "#ffffff" : "#000000";
    context.fillRect(boxLeft + padding + index * segmentWidth, barTop, segmentWidth, barHeight);
  }
  context.strokeStyle = "#ffffff";
  context.lineWidth = 1;
  context.strokeRect(boxLeft + padding, barTop, layout.width, barHeight);

  context.fillStyle = "#ffffff";
  context.textBaseline = "top";
  context.fillText(label, boxLeft + padding, boxTop + padding);
}
