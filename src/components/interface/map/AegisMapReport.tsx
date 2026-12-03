/**
 * AegisMapReport — offscreen OL map that the Assets report captures as a static image.
 *
 * Draws only the selected preset's data layers, the grid, the lander, and every placed asset
 * (markers, uncertainty radii, and name labels), including assets hidden by a visibility flag.
 * Stations, POIs, traverses, actions, and crew positions are never mounted.
 *
 * Self-wraps its own `FeatureSourcesProvider`, so it never touches the editor's shared sources,
 * and a `FixedMapMenuProvider`, so it neither reads nor writes the eyeball-menu cookie.
 *
 * The map is portaled to `document.body` at a fixed size outside the viewport, so the image
 * does not depend on the size of the pane that shows it. It fits the view to the placed assets
 * and the lander,
 * waits until the map has finished loading, and composites every layer canvas into one JPEG.
 * Any later change that re-renders the map (an asset edit, a preset switch) produces a new
 * capture.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { boundingExtent, buffer as bufferExtent, extend as extendExtent } from "ol/extent";
import type { Extent } from "ol/extent";

import { deepEqual } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import { isPlacedLocation } from "utils/assets";

import { AegisMap } from "./AegisMap";
import { useMapContext } from "./MapProvider";
import { FeatureSourcesProvider } from "./FeatureSourcesProvider";
import { FixedMapMenuProvider, type MapMenuSettings } from "./MapMenuProvider";
import { TileLayers } from "./behaviors/TileLayers";
import { Grid } from "./behaviors/Grid";
import { AssetUncertainty } from "./behaviors/AssetUncertainty";
import { AssetMarkers, useVisibleMapAssets } from "./behaviors/AssetMarkers";
import { MarkerLabels } from "./behaviors/MarkerLabels";
import { LanderMarker } from "./behaviors/LanderMarker";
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
            <LanderMarker />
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
 * Fits the view to every placed asset and the lander, then captures the map each time it finishes rendering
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
  const landerLocation = useMissionDocSelector((doc) => doc.landerLocation, deepEqual);
  const onCaptureRef = useRef(onCapture);
  useEffect(() => {
    onCaptureRef.current = onCapture;
  }, [onCapture]);

  // --- Fit the view to the assets (with their uncertainty radii) and the lander ---
  useEffect(() => {
    if (placedAssets.length === 0) return;
    let extent: Extent | null = isPlacedLocation(landerLocation)
      ? bufferExtent(boundingExtent([toMapCoord(landerLocation)]), MINIMUM_FIT_BUFFER_MAP_UNITS)
      : null;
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
  }, [map, placedAssets, landerLocation, toMapCoord, planetRadius]);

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
      drawScaleBar(
        context,
        getGroundMetersPerPixel(map.getView(), planetRadius),
        size[1],
        map.getTargetElement()
      );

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

/** Offset of the scale bar from the map's bottom-left corner, matching the on-screen scale bar. */
const SCALE_BAR_LEFT = 18;
const SCALE_BAR_BOTTOM = 15;
/** Space between the tick labels and the bar. */
const SCALE_BAR_LABEL_GAP = 3;
const SCALE_BAR_DARK = "#111111";
const SCALE_BAR_LIGHT = "#ffffff";

/**
 * Draws the scale bar in the bottom-left corner, in CSS pixel coordinates, the same way the
 * on-screen `ScaleBar` overlay looks: outlined white labels over alternating white and dark
 * segments with a dark edge, and no background.
 */
function drawScaleBar(
  context: CanvasRenderingContext2D,
  metersPerPixel: number,
  mapHeight: number,
  mapElement: HTMLElement
): void {
  const config = MODE_CONFIGS.report.scaleBar;
  const layout = getScaleBarLayout(metersPerPixel, config);
  if (!layout) return;
  const { width, ticks, symbol } = layout;
  const segments = ticks.length - 1;
  const segmentWidth = width / segments;
  const barLeft = SCALE_BAR_LEFT;
  const barTop = mapHeight - SCALE_BAR_BOTTOM - config.barHeight;

  // Bar: dark 1 px edge, white fill, dark even segments, then a white 1 px inner border.
  context.fillStyle = SCALE_BAR_DARK;
  context.fillRect(barLeft - 1, barTop - 1, width + 2, config.barHeight + 2);
  context.fillStyle = SCALE_BAR_LIGHT;
  context.fillRect(barLeft, barTop, width, config.barHeight);
  context.fillStyle = SCALE_BAR_DARK;
  for (let index = 1; index < segments; index += 2) {
    context.fillRect(barLeft + index * segmentWidth, barTop, segmentWidth, config.barHeight);
  }
  context.strokeStyle = SCALE_BAR_LIGHT;
  context.lineWidth = 1;
  context.strokeRect(barLeft + 0.5, barTop + 0.5, width - 1, config.barHeight - 1);

  // Labels use the page font at the overlay's size (0.8em of `fontScale` em), weight 600, with
  // a 2 px dark outline drawn under the fill.
  const computedStyle = getComputedStyle(mapElement);
  const fontSize = parseFloat(computedStyle.fontSize) * config.fontScale * 0.8;
  context.font = `600 ${fontSize}px ${computedStyle.fontFamily}`;
  context.textBaseline = "bottom";
  context.lineJoin = "round";
  context.lineWidth = 2;
  context.strokeStyle = SCALE_BAR_DARK;
  context.fillStyle = SCALE_BAR_LIGHT;
  const labelBottom = barTop - 1 - SCALE_BAR_LABEL_GAP;
  const drawLabel = (text: string, x: number, align: CanvasTextAlign) => {
    context.textAlign = align;
    context.strokeText(text, x, labelBottom);
    context.fillText(text, x, labelBottom);
  };

  if (!config.showTickLabels) {
    drawLabel(`${ticks[segments]} ${symbol}`, barLeft + width / 2, "center");
    return;
  }
  // Each value is centered on its tick; the unit follows the last value.
  ticks.forEach((value, index) => {
    const x = barLeft + index * segmentWidth;
    drawLabel(value, x, "center");
    if (index === segments) {
      drawLabel(` ${symbol}`, x + context.measureText(value).width / 2, "left");
    }
  });
}
