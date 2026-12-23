/**
 * PosEntries — behavior component for Position Entry (POS) markers and paths.
 *
 * POS markers are OL vector features on the shared `posSource` (one Point per
 * entry), styled by `buildPosMarkerStyleFunction` (stacked posType icons + color
 * bars). Rendering them as features — rather than the former `ol/Overlay` DOM
 * nodes — makes them hit-testable and editable through the same paths as every
 * other marker: `InteractionManager` finds them via `getFeatureById`, and
 * click/hover go through `forEachFeatureAtPixel`.
 *
 * POS paths use a canvas-rendered VectorLayer for performance (`posPathSource`).
 *
 * Uncertainty radii are filled circles on an own (non-shared) layer at `Z_INDEX.CIRCLES`, one
 * per drawn marker with a positive radius, rebuilt in full on change. They have no ids, so they
 * can never be an edit target, and are not interactive. The selected entry's circle gets a white
 * stroke on the editor.
 *
 * Entries come from `useMapPosEntries`, so on the editor the open edit session is drawn under its
 * entry's uuid, and the edited or in-edit entry stays visible regardless of filters. Entries are
 * ordered newest-first by PET (`orderPosEntriesNewestFirst`).
 *
 * Labels (ticking PET-relative text) are NOT rendered here — they live on the
 * shared label layer (`MarkerLabels`), anchored to each entry's location.
 *
 * Display modes are controlled by `mapDisplayPos` from the eyeball menu:
 *   - 4 marker modes (all/latest/faded/none)
 *   - 3 label modes (all/latest/none)
 *   - 4 path modes (all/latest/faded/none)
 *   - N source filters
 *   - 2 path groupings (merged across sources / separate per source)
 *
 * Returns null — headless behavior component.
 */

import { useEffect, useRef, useMemo } from "react";
import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import { Circle as CircleGeom, LineString } from "ol/geom";
import { fromCircle } from "ol/geom/Polygon";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import type { MapBrowserEvent } from "ol";

import { useAppSelector, deepEqual, refEqual } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import { useAppDispatch } from "utils/useAppDispatch";
import { setSelectedPosEntryUuid } from "store/rex";
import { setHoverUuidsForPosEntry, clearMapItemHover } from "store/hover";
import { thunkSelectEVASequenceItem } from "store/thunk/crossThunk";
import { getEgressStationUuid } from "operations/helpers/evaSequence";
import {
  getLatestPosEntriesByType,
  getPosEntryRadiusColor,
  orderPosEntriesNewestFirst,
} from "utils/posEntries";

import { useMapContext } from "../MapProvider";
import { MODE_CONFIGS } from "../utils/modeConfig";
import { useFeatureSourcesContext } from "../FeatureSourcesProvider";
import { useMapMenuContext } from "../MapMenuProvider";
import { useCoordConverters } from "../hooks/useCoordConverters";
import { useMapPosEntries } from "../hooks/useMapPosEntries";
import { reconcileFeatures, type FeatureDescriptor } from "../utils/featureReconciler";
import { buildPosPathStyleFunction } from "../utils/styles/posPath";
import { buildPosMarkerStyleFunction, type PosMarkerIcon } from "../utils/styles/posMarker";
import { buildUncertaintyRadiusStyleFunction } from "../utils/styles/uncertaintyRadius";
import { Z_INDEX } from "../utils/zIndex";

import { PICK_AN_ICON } from "utils/emojis";
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CIRCLE_VERTICES = 128;

/**
 * Filter POS entries by source UUIDs and location validity.
 */
function filterPosEntries(posEntries: PosEntry[], mapDisplayPos: MapSubmenuPos): PosEntry[] {
  const withLocations = posEntries.filter(
    (e) => e.location && !isNaN(e.location.lat) && !isNaN(e.location.lng)
  );

  if (mapDisplayPos.sourceUuids.length > 0) {
    return withLocations.filter((e) => mapDisplayPos.sourceUuids.includes(e.posSourceUuid));
  }
  return withLocations;
}

/** A POS entry resolved to the data the marker style function needs. */
interface PosMarkerFeature {
  uuid: string;
  location: AEGISPoint;
  posMarkers: PosMarkerIcon[];
  faded: boolean;
  uncertaintyMeters: number;
  color: string | null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function PosEntries(): null {
  const { map, mode } = useMapContext();
  const config = MODE_CONFIGS[mode];
  const dispatch = useAppDispatch();
  const { posSource, posPathSource } = useFeatureSourcesContext();
  const { submenuPos: mapDisplayPos } = useMapMenuContext();
  const { toMapCoord } = useCoordConverters();

  // --- Redux UI state ---
  const selectedRexUuid = useAppSelector((s) => s.rex.selectedRexUuid, refEqual);
  const mapDirective = useAppSelector((s) => s.map.mapDirective, refEqual);
  const inEditUuid = useAppSelector(
    (s) => (mode === "editor" ? (s.rex?.posEntryInEdit?.uuid ?? null) : null),
    refEqual
  );
  const selectedPosEntryUuid = useAppSelector(
    (s) => (mode === "editor" ? (s.rex?.selectedPosEntryUuid ?? null) : null),
    refEqual
  );

  // While any map directive is active, reference markers stay visible but become
  // non-interactive — the edited item is manipulated only by InteractionManager.
  const editActive = !!mapDirective;

  // --- Automerge doc state ---
  const selectedRex = useMissionDocSelector((m) => {
    return selectedRexUuid ? (m.rexes?.[selectedRexUuid] ?? null) : null;
  }, deepEqual);

  const posEntries = useMapPosEntries();

  const posTypes = useMissionDocSelector((m) => {
    return selectedRexUuid ? (m.rexes?.[selectedRexUuid]?.posTypes ?? []) : [];
  }, deepEqual);

  const posSources = useMissionDocSelector((m) => {
    return selectedRexUuid ? (m.rexes?.[selectedRexUuid]?.posSources ?? []) : [];
  }, deepEqual);

  const egressLocation = useMissionDocSelector((m) => {
    if (!selectedRexUuid) return null;
    const rex = m.rexes?.[selectedRexUuid];
    if (!rex) return null;
    const eva = m.evas?.[rex.evaUuid];
    return m.stations?.[getEgressStationUuid(eva?.sequence)]?.location ?? null;
  }, deepEqual);

  // --- Layers (one per map) ---
  const markerLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const pathLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const radiusLayerRef = useRef<VectorLayer<VectorSource> | null>(null);

  useEffect(() => {
    const markerLayer = new VectorLayer({ source: posSource, zIndex: Z_INDEX.POS_MARKERS });
    const pathLayer = new VectorLayer({ source: posPathSource, zIndex: Z_INDEX.POS_ENTRIES });
    const radiusLayer = new VectorLayer({ source: new VectorSource(), zIndex: Z_INDEX.CIRCLES });
    map.addLayer(markerLayer);
    map.addLayer(pathLayer);
    map.addLayer(radiusLayer);
    markerLayerRef.current = markerLayer;
    pathLayerRef.current = pathLayer;
    radiusLayerRef.current = radiusLayer;

    return () => {
      map.removeLayer(markerLayer);
      map.removeLayer(pathLayer);
      map.removeLayer(radiusLayer);
      markerLayerRef.current = null;
      pathLayerRef.current = null;
      radiusLayerRef.current = null;
    };
  }, [map, posSource, posPathSource]);

  // --- Compute which entries to show ---
  // Shown in every section whenever a REX is selected.
  const shouldShow = mapDisplayPos.show && !!selectedRex;

  const filteredEntries = useMemo(() => {
    if (!shouldShow) return [];
    return orderPosEntriesNewestFirst(filterPosEntries(posEntries, mapDisplayPos));
  }, [shouldShow, posEntries, mapDisplayPos]);

  const latestByType = useMemo(() => getLatestPosEntriesByType(filteredEntries), [filteredEntries]);

  // Set of UUIDs that are "latest" for at least one posType
  const latestUuids = useMemo(() => {
    const set = new Set<string>();
    for (const entries of Object.values(latestByType)) {
      if (entries[0]) set.add(entries[0].uuid);
    }
    return set;
  }, [latestByType]);

  // The pos entry being placed on the map or edited in the Positions tab, if any. Kept
  // visible regardless of eyeball/source filters so InteractionManager can find its
  // feature to attach the Translate, and so the unsaved draft stays visible.
  const editingUuid =
    mapDirective?.mapItemType === "posEntry" &&
    (mapDirective.mapAction === "editMarker" || mapDirective.mapAction === "createMarker")
      ? mapDirective.uuid
      : inEditUuid;

  // --- Resolve visible marker features ---
  const markerFeatures = useMemo((): PosMarkerFeature[] => {
    // Order icons by their position in the REX's posTypes list (EV1, EV2, Cart, …)
    // so the stack is stable regardless of the order the user toggled types in.
    const posTypeIndex = (uuid: string): number => {
      const idx = posTypes.findIndex((p) => p.uuid === uuid);
      return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
    };
    const toPosMarkers = (uuids: string[]): PosMarkerIcon[] =>
      [...uuids]
        .sort((a, b) => posTypeIndex(a) - posTypeIndex(b))
        .map((ptUuid) => {
          const pt = posTypes.find((p) => p.uuid === ptUuid);
          return {
            emoji: pt?.icon ?? PICK_AN_ICON,
            isEV: (pt?.name ?? "").substring(0, 2) === "EV",
            color: pt?.pathColor ?? "#888",
          };
        });

    const result: PosMarkerFeature[] = [];
    const drawn = new Set<string>();

    if (shouldShow && mapDisplayPos.showMarkers) {
      for (const entry of filteredEntries) {
        if (!entry.location) continue;

        // Skip entries at egress location (epsilon — exact float equality misses
        // entries that round-tripped through projection or were edited/re-saved).
        // 1e-7° ≈ 1 cm at Earth-equator latitudes; below any meaningful pos drift.
        if (
          entry.uuid !== editingUuid &&
          egressLocation &&
          Math.abs(entry.location.lat - egressLocation.lat) < 1e-7 &&
          Math.abs(entry.location.lng - egressLocation.lng) < 1e-7
        ) {
          continue;
        }

        const isRecent = latestUuids.has(entry.uuid);
        const effectiveShowOldMarkers = config.pos.showOldMarkers && mapDisplayPos.showOldMarkers;
        if (!effectiveShowOldMarkers && !isRecent && entry.uuid !== editingUuid) continue;

        // Latest-only mode shows only the posTypes this entry is latest for.
        let visiblePosTypeUuids: string[];
        if (!effectiveShowOldMarkers && isRecent) {
          visiblePosTypeUuids = entry.posTypeUuids.filter(
            (ptUuid) => latestByType[ptUuid]?.[0]?.uuid === entry.uuid
          );
        } else {
          visiblePosTypeUuids = entry.posTypeUuids;
        }

        const posMarkers = toPosMarkers(visiblePosTypeUuids);
        if (posMarkers.length === 0) continue;

        result.push({
          uuid: entry.uuid,
          location: entry.location,
          posMarkers,
          faded: mapDisplayPos.fadeOldMarkers && !isRecent,
          uncertaintyMeters: entry.uncertaintyMeters ?? 0,
          color: entry.color ?? null,
        });
        drawn.add(entry.uuid);
      }
    }

    // Always keep the entry being edited on the map, even if filters hide it.
    if (editingUuid && !drawn.has(editingUuid)) {
      const entry = posEntries.find((e) => e.uuid === editingUuid);
      if (entry?.location) {
        const posMarkers = toPosMarkers(entry.posTypeUuids);
        if (posMarkers.length > 0) {
          result.push({
            uuid: entry.uuid,
            location: entry.location,
            posMarkers,
            faded: false,
            uncertaintyMeters: entry.uncertaintyMeters ?? 0,
            color: entry.color ?? null,
          });
        }
      }
    }

    return result;
  }, [
    shouldShow,
    mapDisplayPos,
    filteredEntries,
    latestUuids,
    latestByType,
    egressLocation,
    config,
    posTypes,
    posEntries,
    editingUuid,
  ]);

  // --- Reconcile marker features on shared source ---
  useEffect(() => {
    const mapper = (m: PosMarkerFeature): FeatureDescriptor => ({
      id: m.uuid,
      geometry: new Point(toMapCoord(m.location)),
      properties: {
        mapItemType: "posEntry",
        posMarkers: m.posMarkers,
        faded: m.faded,
      },
    });

    reconcileFeatures(posSource, markerFeatures, mapper);
    // Force repaint so composite icon/bar changes are picked up by the style fn.
    posSource.changed();
  }, [markerFeatures, posSource, toMapCoord]);

  // --- Uncertainty radius circles (own layer, rebuilt in full) ---
  useEffect(() => {
    const source = radiusLayerRef.current?.getSource();
    if (!source) return;
    const features: Feature[] = [];
    for (const marker of markerFeatures) {
      const color = getPosEntryRadiusColor(marker);
      if (!color) continue;
      const center = toMapCoord(marker.location) as [number, number];
      const feature = new Feature({
        geometry: fromCircle(new CircleGeom(center, marker.uncertaintyMeters), CIRCLE_VERTICES),
      });
      feature.setProperties({ posEntryUuid: marker.uuid, color }, true);
      features.push(feature);
    }
    source.clear(true);
    source.addFeatures(features);
  }, [markerFeatures, toMapCoord, map]);

  useEffect(() => {
    radiusLayerRef.current?.setStyle(
      buildUncertaintyRadiusStyleFunction(selectedPosEntryUuid ?? null, "posEntryUuid")
    );
  }, [selectedPosEntryUuid, map]);

  // --- Marker style ---
  useEffect(() => {
    const layer = markerLayerRef.current;
    if (!layer) return;
    layer.setStyle(buildPosMarkerStyleFunction(config));
  }, [config]);

  // --- Click handler ---
  useEffect(() => {
    if (!config.map.interactive) return;
    if (editActive) return; // reference markers are non-interactive during an edit

    const handleClick = (evt: MapBrowserEvent) => {
      const hit = map.forEachFeatureAtPixel(evt.pixel, (f) => f, {
        layerFilter: (l) => l === markerLayerRef.current,
        hitTolerance: 8,
      });
      if (hit) {
        evt.stopPropagation();
        const uuid = hit.getId() as string;
        dispatch(setSelectedPosEntryUuid(uuid));
        dispatch(thunkSelectEVASequenceItem({ sequenceItemUuid: null }));
      }
    };

    map.on("click", handleClick);
    return () => map.un("click", handleClick);
  }, [map, config.map.interactive, editActive, dispatch]);

  // --- Hover handler ---
  useEffect(() => {
    if (!config.map.interactive) return;
    if (editActive) return; // reference markers are non-interactive during an edit

    let isHovering = false;

    const handlePointerMove = (evt: MapBrowserEvent) => {
      const hit = map.forEachFeatureAtPixel(evt.pixel, (f) => f, {
        layerFilter: (l) => l === markerLayerRef.current,
        hitTolerance: 8,
      });
      if (hit) {
        dispatch(setHoverUuidsForPosEntry(hit.getId() as string));
        const el = map.getTargetElement();
        if (el) el.style.cursor = "pointer";
        isHovering = true;
      } else if (isHovering) {
        dispatch(clearMapItemHover());
        const el = map.getTargetElement();
        if (el) el.style.cursor = "";
        isHovering = false;
      }
    };

    map.on("pointermove", handlePointerMove);
    return () => {
      map.un("pointermove", handlePointerMove);
      if (isHovering) dispatch(clearMapItemHover());
      const el = map.getTargetElement();
      if (el) el.style.cursor = "";
    };
  }, [map, config.map.interactive, editActive, dispatch]);

  // --- Reconcile path features ---
  useEffect(() => {
    posPathSource.clear();

    if (!shouldShow || !mapDisplayPos.showPaths || config.pos.drawPathWeight === false) return;

    // "merged": one path per posType through every shown source's entries, colored by posType.
    // "separate": one path per posType per source, colored by the source.
    const pathGroups: { id: string; color: string; entries: PosEntry[] }[] = [];
    for (const posType of posTypes) {
      const entriesForType = filteredEntries.filter((e) => e.posTypeUuids.includes(posType.uuid));
      if (mapDisplayPos.pathMode === "separate") {
        for (const posSource of posSources) {
          pathGroups.push({
            id: `posPath-${posSource.uuid}-${posType.uuid}`,
            color: posSource.pathColor,
            entries: entriesForType.filter((e) => e.posSourceUuid === posSource.uuid),
          });
        }
      } else {
        pathGroups.push({
          id: `posPath-${posType.uuid}`,
          color: posType.pathColor,
          entries: entriesForType,
        });
      }
    }

    // Entries are sorted newest-first; paths are drawn oldest-to-newest.
    const addPath = (id: string, color: string, entries: PosEntry[], opacity: number) => {
      const feature = new Feature({
        geometry: new LineString(
          entries
            .slice()
            .reverse()
            .map((e) => toMapCoord(e.location))
        ),
        color,
        opacity,
      });
      feature.setId(id);
      posPathSource.addFeature(feature);
    };

    for (const { id, color, entries } of pathGroups) {
      if (entries.length < 2) continue;

      if (!mapDisplayPos.showOldPaths) {
        // Latest-only: one short polyline through the latest 2 entries
        addPath(id, color, entries.slice(0, 2), 0.6);
      } else if (mapDisplayPos.fadeOldPaths) {
        // Faded old segment
        const oldEntries = entries.slice(1);
        if (oldEntries.length >= 2) addPath(`${id}-faded`, color, oldEntries, 0.2);
        // Latest segment (not faded)
        addPath(`${id}-latest`, color, entries.slice(0, 2), 0.6);
      } else {
        // No fade — single path
        addPath(id, color, entries, 0.6);
      }
    }
  }, [
    shouldShow,
    filteredEntries,
    posTypes,
    posSources,
    mapDisplayPos,
    config,
    posPathSource,
    toMapCoord,
  ]);

  // --- Style for path layer ---
  useEffect(() => {
    const layer = pathLayerRef.current;
    if (!layer) return;
    const weight = config.pos.drawPathWeight;
    if (weight === false) {
      layer.setStyle(buildPosPathStyleFunction());
      return;
    }
    // Match the traverse chevrons for this mode: same arrow size, rendered at
    // scale 1 exactly like the traverse arrows (`pushSegmentArrows`).
    layer.setStyle(buildPosPathStyleFunction(weight, config.traverse.arrowSize));
  }, [config.pos.drawPathWeight, config.traverse.arrowSize]);

  return null;
}
