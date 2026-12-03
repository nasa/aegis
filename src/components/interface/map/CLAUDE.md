# OpenLayers Map — Claude Code Context

Read this before touching anything under `src/components/interface/map/`. It is the
architecture + bug-fixing reference for the OpenLayers (OL) map.

OL is the **only** map implementation. The old Leaflet code, npm packages, and the
`?ol` feature flag are gone — don't look for a toggle. (Note: `src/pages/testMapPerformant.tsx`
is a standalone experimental sandbox route, NOT part of the real map — ignore it unless
explicitly working on it.)

---

## 1. Mental model

The map is a tree of **headless behavior components**. Each returns `null`, reads Redux +
Automerge state, and imperatively manipulates the OL `Map` instance obtained from
`useMapContext()`. There is no single "render the map" function — each behavior owns exactly
one concern (one layer, one interaction, one overlay) and reconciles it against state in a
`useEffect`.

```
<MapMenuProvider>              // eyeball display toggles (+ cookie persistence)
  <FeatureSourcesProvider>     // shared VectorSources
    <AegisMap mode=...>        // renders container div + <MapProvider>
      <MapProvider>            // creates the ol/Map, registers projection, sets the View
        <TileLayers/>          // ← behavior components, all return null
        <StationMarkers/>
        <InteractionManager/>
        <MapOverlays/>         // ← React UI drawn over the canvas (NOT ol/Overlay)
        ...
```

### The entry points

| File                    | `mode`        | Notes                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AegisMapEditor.tsx`    | `"editor"`    | Full feature set. Self-wraps `FeatureSourcesProvider`. Only editor has POI/measurement/interaction/highlight/timeline behaviors and zoom controls.                                                                                                                                         |
| `AegisMapDashboard.tsx` | `"dashboard"` | Adds `FollowModeProvider` + `FollowMode` behavior. No editing behaviors.                                                                                                                                                                                                                   |
| `AegisMapMinimap.tsx`   | `"minimap"`   | Stripped down. Adds `BigMapBoundsBox` + `AutoFitBounds`. Non-interactive. Has no eyeball menu, but mirrors the dashboard menu's scale-bar, traverse-arrow, and Assets toggles via `DashboardBoundsProvider` (see §2). Assets never draw here (`MODE_CONFIGS.minimap.asset.show` is false). |
| `AegisMapReport.tsx`    | `"report"`    | Offscreen map the Assets report captures as a JPEG (see below). Self-wraps `FeatureSourcesProvider` and `FixedMapMenuProvider`. Mounts only `TileLayers`, `Grid`, `AssetUncertainty`, `AssetMarkers`, `LanderMarker`, `MarkerLabels`. Non-interactive.                                     |

`MapMode` is defined in `src/typings/map/ol.d.ts` (`"editor" | "dashboard" | "minimap" | "report"`).

**Report map capture (`AegisMapReport`).** Portaled to `document.body` in a fixed 1600×1000 CSS px
container outside the viewport, so the image does not depend on the pane size. It fits the view
to every placed asset (buffered by each uncertainty radius) and the lander, and never zooms closer than
0.1 ground m/px, measured with `getGroundMetersPerPixel` so it holds in every projection. After
each `rendercomplete` that is not followed by a `loadstart` for 600 ms, it calls `renderSync()` and
composites every `.ol-layer canvas` (opacity + CSS transform, OL's export-map method) inside
`postcompose`, because WebGL (COG) canvases are only readable in the task that drew them. The
capture's own `rendercomplete` is ignored. A scale bar is drawn onto the image to look like the on-screen `ScaleBar` (outlined white tick labels over white/dark segments, no background, page font, `MODE_CONFIGS.report.scaleBar` = the editor's values). A 20 s fallback
captures with `complete: false` if a load never finishes. A tile served without CORS headers taints
the canvas; `toDataURL` then throws and the report shows an error instead of an image. Any
re-render (asset edit, preset switch) produces a new capture; the caller's `refreshKey` forces a
render when its inputs change.

> **Provider-nesting contract (implicit and load-bearing):** `AegisMapDashboard` and
> `AegisMapMinimap` do **NOT** self-wrap `FeatureSourcesProvider` or `DashboardBoundsProvider`.
> The dashboard **page** (`src/pages/dashboard.tsx`) must wrap _both_ maps in a single shared
> `FeatureSourcesProvider` + `DashboardBoundsProvider` so they share sources and viewport sync.
> If a dashboard/minimap is rendered without those ancestors, `useContext` throws. Each map
> still wraps its own `MapMenuProvider`.

---

## 2. Providers / context

- **`MapProvider`** — creates the single `ol/Map` (once), registers the projection with proj4,
  builds the `View`, provides `{ map, mode }` via `MapContext` / `useMapContext()`.
  - The map is created **once** when projection config first arrives and disposed only on
    unmount. There is intentionally **no cleanup in the init effect** — it must survive
    re-renders and dependency changes. A `mapRef` guard prevents recreation.
  - A `ResizeObserver` calls `map.updateSize()`. Zoom controls only added in editor mode.
  - `MapContext` is exported so tests can stub it with a hand-rolled `Map`.
- **`FeatureSourcesProvider`** — creates ONE `VectorSource` per feature type (`useMemo([])`)
  shared across sibling maps. See §5. **Do not add deps to that `useMemo`** or sources get
  recreated and orphan every layer.
- **`MapMenuProvider`** — all "eyeball menu" display toggles. Split into value context
  (`useMapMenuContext`) + setter context (`useMapMenuSetters`) so value readers don't re-render
  on setter reference. Persists to the `AEGIS_Map_Menu_Settings` cookie. Each map has its own
  provider (separate state trees) but they **share the cookie** — a change on one map persists
  and loads into the other on next mount; live changes are not synced. `FixedMapMenuProvider`
  (same file) supplies constant settings with no-op setters and no cookie, for the report map
  (assets and asset labels on, every other marker type off). **Exception:** the minimap
  has no menu of its own and mirrors the dashboard menu's `showScaleBar`, `showArrows`, and
  `submenuAssets.show` **live** via `DashboardBoundsProvider` — see the bridge components in
  `MapMenuMinimapBridge.tsx` (`DashboardMenuPublisher` pushes those values from the dashboard menu
  into the shared context; `MinimapMenuSubscriber` copies `showArrows` and the Assets toggle back
  into the minimap's own provider so `TraverseLines` and the asset behaviors read them; the
  minimap's `ScaleBar` is gated on the shared `showScaleBar`). The mirrored Assets toggle does
  not make assets draw on the minimap, though — `MODE_CONFIGS.minimap.asset.show` is false, so
  the asset behaviors stay mounted but inert. The minimap draws no labels, so Asset Labels is
  not mirrored.
- **The editor's provider wraps the whole mission dockview layout** (`pages/mission.tsx`), so the
  floating widgets (Map Item Visibility and the Rex Menu's Assets tab) read and set the editor's
  toggles directly — e.g. Place on Map / Edit Pos. turns Assets + Asset Labels back on.
- **`FollowModeProvider`** (dashboard only) — `followMode` toggle + per-item `followModeOptions`
  keyed `"stations"`, `"traverses"`, and each running-REX pos-type uuid. The options are derived
  during render from the running REX's `posTypes` plus the follow state the user has toggled
  (EV1/EV2 followed by default), so a `posTypes` change keeps the user's choices.
  `setFollowModeOptions` takes a full options object, not an updater function, because the stored
  state holds only user-set entries.
- **`DashboardBoundsProvider`** — lifts the dashboard map's viewport `Extent` (projected CRS)
  into context so the minimap can draw the bounds box + auto-fit. Both maps must share a
  projection for the box to render correctly. Also carries the two eyeball toggles the minimap
  mirrors from the dashboard menu (`showScaleBar`, `showArrows`) — the shared dashboard↔minimap
  channel for those values (see `MapMenuProvider` above) — plus `gridSpacing`, the grid line/label
  spacing in metres that the dashboard `Grid` last drew (see §12 Grid). A dynamic grid's spacing
  carries its `system.key`, and a minimap on another system (e.g. mid scheme switch) ignores it.
  `setGridSpacing` keeps the previous object when the values are unchanged, because the
  dashboard republishes every animation frame while panning. `useOptionalDashboardBoundsContext()` returns `null` instead of
  throwing, for behaviors that also run on the editor map.

---

## 3. Projections & coordinates

Projections are registered once in `MapProvider` via `proj4.defs()` + `register(proj4)`.
Three projection paths:

- **Custom non-Mercator** (lunar polar stereographic etc.): `projIsCustom` + a proj4 string +
  custom resolutions/extent. `projCode` = the `projEpsg` value.
- **Custom "Mercator"**: `projEpsg === "EPSG:3857"` but custom → `projCode` = `AEGIS:{missionId}`.
- **Default**: `EPSG:3857`.

**`useCoordConverters()`** (`hooks/useCoordConverters.ts`) returns `toMapCoord` /
`toAegisPoint` / `projCode`. `createCoordConverters()` is a pure factory (testable without React).

Bug-prone details:

- **lng/lat order**: `toMapCoord` packs `[point.lng, point.lat]`; `toAegisPoint` destructures
  `[lng, lat]`. Getting this backwards is the classic coordinate bug.
- `toMapCoord` returns `[0, 0]` (projection origin) for a null lat/lng — **fails silently**, not
  an error.
- The projection **must be registered** before the converters run (MapProvider handles it).
- The `projCode` derivation logic is **duplicated** in `MapProvider`, `useCoordConverters` and
  `getLgrsMapProjection` (`utils/lgrs/mapProjection.ts`) — keep all three in sync or the View, the
  converters and the LGRS grid/readout target different CRS.
- Distances/bearings for traverses/measurements are computed **geodesically from lat/lng**
  (haversine; on Earth and Moon, the grid-north bearing in the origin's CRS of the
  mission's grid system from `utils/lgrs/bearing.ts`, NaN → `—` via `formatBearingDegrees`) in
  `utils/mapping/geoMath.ts`, **not** from
  projected geometry — projected length over-reports on distorted projections (Web Mercator
  ≈ sec(lat)) and near the pole. `TimelineAstronaut` interpolates position with
  `LineString.getCoordinateAt()` in projected CRS (fine — it's a screen position, not a distance).

**LGRS grid system and map binding.** Every CRS-dependent behaviour (readouts, pane and export
coordinates, bearings, the dynamic grid) goes through an `LgrsGridSystem`
(`src/typings/lgrs.d.ts`); the planner, clipping and map binding are body-neutral. The Moon is
`moonGridSystem` (`@bfeist/planetary-grid-reference/moon`, LTM/LPS). Earth is
`getEarthGridSystem(scheme)` (`@bfeist/planetary-grid-reference/analogs`): WGS84 UTM zones (Norway/Svalbard exceptions included) and UPS caps, one
cached instance per scheme. The Earth grid uses the published ACC format for 1 km letters and
digits, with an AEGIS-specific area prefix: MGRS 100 km square + `ABCD` 25 km sub-area
(`15RTNDC X51 W77`). The 25 km areas sit
on UTM 25 km multiples, so they don't line up with the site-centred USGS terrestrial training
grids. Missions that need to match those maps use manually generated grids in `server-file`
mode (see `src/utils/lgrs/README.md`, "Matching USGS training maps"). Canonical MGRS
(`15R TN 9751 7177`, condensed `TN 9751 7177`) truncates digits. Both schemes share zones, lines
and grid north; only labels and box spacings differ (ACC 10 m–25 km, MGRS 10 m–100 km). Earth has
no zone tier, so its grid is hidden at continental zoom. CRS ids mean something only together
with their system. `getMissionGridSystem(mission)`
(`utils/lgrs/system.ts`) resolves a mission's system and its dynamic-grid compatibility;
components use `useMissionGridSystem()` / `useMissionCoordinateSystem()`
(`hooks/useMissionGridSystem.ts`, both null for unsupported bodies such as Mars).
The reference system comes from `mission.planet`: Moon uses `moon-m2025` globally and
Earth uses `earth-wgs84`. Earth draws an uploaded grid when `serverFileGrid` is present,
otherwise its dynamic grid; Moon always uses its dynamic grid. Dynamic coordinate readouts and
grid-north bearings use the planet's reference system. Uploaded Earth grids retain their
custom coordinate readouts and true-north bearings. Earth
missions (`earth-wgs84`) are labelled in `mission.earthGridLabelScheme`, set in the mission
admin editor; the Moon always uses ACC. Map, readouts and exports share that scheme. The mouse
readout identifies `ACC` / `MGRS` on Earth and `LGRS` on the Moon, with explanatory tooltips
(no tag for an uploaded `server-file` grid).
`MapMenuProvider` keeps any saved fixed grid spacing but
exposes it only while the active system offers it (`getFixedGridSpacings`), otherwise `auto`.
`getLgrsMapProjector(getLgrsMapProjection(mission))` is the
cached, system-independent map ↔ lat/lon converter used by the mouse readout. It builds proj4
converters once per projection and has closed-form fast paths (bit-identical to proj4) for polar
stereographic, Web Mercator and `+approx` tmerc maps. `getLgrsGridBinding(projection, system)`
(`@bfeist/planetary-grid-reference/grid`, cached by projection + `system.key`) adds map ↔ grid E/N for the
dynamic grid; its `getAffine(crs)` reports when the map CRS is affine to a grid CRS, so grid lines
can stay two-vertex segments. Lunar compatibility is the exact lunar radius plus a projection
proj4 can build (any lunar projection, including the default EPSG:3857). Earth needs only a
buildable projection; a radius that is not Earth-scale is an admin warning, not a block.

Tile resolutions for legacy raster layers come from `buildLegacyResolutions()`
(`utils/parsers/leafletShim.ts`). **Critical:** use the API `projResUnitsPerPixel`, NOT the XML
`units-per-pixel` — only the API value yields tile coords that exist on S3. This is documented
in three places (leafletShim, tilemapResource, layerFactory); don't "fix" it.

---

## 4. Feature reconciliation — the biggest footgun

`utils/featureReconciler.ts` → `reconcileFeatures(source, items, mapper, createFeature?)`:
diffs desired items (by stable `uuid` used as OL feature id) against `source.getFeatures()`,
then adds/updates/removes **without recreating features** (preserves OL identity, selection,
hover, drag state). Used by most marker/line behaviors.

Traps that cause real bugs:

1. **Properties are MERGED, not replaced.** `feature.setProperties(props, /*silent*/true)` only
   sets keys present in the descriptor. **Stale keys are never removed.** This is the root cause
   behind the measurement/traverse "withhold segment arrays while editing then ignore the stale
   ones" dance (see §6).
2. **Change detection is shallow (`!==`).** If a prop value is an object/array mutated in place
   (same reference), the update is skipped and no redraw happens. Callers must pass new references.
3. **`feature.changed()` only fires when geometry or a prop actually changed.** Some behaviors
   (`PoiMarkers`, `StationMarkers`) additionally call `source.changed()` after reconcile to force
   an icon repaint.
4. **`geometryEquals` compares `getType()` + `JSON.stringify(getCoordinates())`.** Only valid for
   `SimpleGeometry`. Geometries without `getCoordinates` both stringify to `undefined` → treated
   equal → geometry update silently dropped. Also a perf hotspot for huge coordinate arrays.
5. **Features with no id are always removed** in pass 1.
6. **Duplicate ids in `items`**: last wins (silent dedup).

---

## 5. Shared feature sources

`FeatureSourcesProvider` creates one `VectorSource` per type:
`stationSource, traverseSource, posSource, posPathSource, circleSource, poiSource, assetSource,
actionSource, walkbackSource, measurementSource, highlightSource, labelSource`.

- One instance per page, **shared across dashboard + minimap**. Each map builds its own
  `VectorLayer` (with per-mode styles) over the shared source. A feature mutation redraws on
  **every** sibling map's layer.
- **Consequence:** per-map visual differences must live in the **per-layer style function**, not
  in feature geometry/props. Reconciling a shared source in one mode's component mutates the
  features every map sees.
- **All marker labels** (lander/station/poi/action/pos/asset) live on the single shared `labelSource`,
  not on the marker layers — this enables one overlap-dimming pass and the drag-to-reposition
  system (`MarkerLabels` + `ol/interaction/Translate`). See §8 MarkerLabels.

Some behaviors deliberately use their **own** (non-shared) sources: `Grid`, `Circles`,
`AssetUncertainty`, `HoverHighlight`, `SelectionHighlight`, `BigMapBoundsBox`, and the POS
uncertainty-radius layer in `PosEntries`.

---

## 6. Editing & interactions (the subtle part)

`InteractionManager.tsx` maps `state.map.mapDirective` (Redux) to exactly one active OL
interaction at a time (`Translate` / `Modify`) + click/pointermove handlers + cursor. UI
components dispatch `updateMapDirective(...)`. Directives: `createMarker`, `editMarker`,
`editPolyline`, and their `cancel*`/`save*` variants.

Key behaviors:

- **`findFeatureOnMap(map, id)`** iterates every layer source by id — OL has no global feature
  registry. **Walkback features use a prefixed id `walkback-${uuid}`** (matches `WalkbackLines`).
  If the feature isn't found, the directive is cleared.
- **Auto-cancel-on-navigate:** when an edit becomes active, `InteractionManager` snapshots a
  `selectionKey` (section + selected poi/station/seq-item/measurement). If that key later changes,
  it dispatches `updateMapDirective(null)`. This prevents a stale `Modify`/`Translate` surviving a
  context switch — the bug it fixes let you "drag when not in edit mode" and crashed on the next
  edit. posEntry edits are excluded from this watcher. Asset directives are section-agnostic:
  their key is the selected asset uuid only, so section/EVA/REX/POI/station changes keep them.
- **Crew position and asset edits are staged in Redux** so the map, `InteractionManager`, and
  thunks can all read them. Crew positions (`state.rex.posEntryInEdit`, bound to one REX by
  `rexUuid`) and assets (`state.asset.inEdit`) keep every edited field, including the location, in
  the in-edit session and write it in one change on Save. Other map-editable items have no staged
  copy and save directly.
- **Asset and crew position locations go to the in-edit session, not the doc.** The `"asset"` and
  `"posEntry"` branches of `saveItemPosition` (used by the `createMarker` click, `editMarker` click,
  and `translateend`) dispatch `thunkSetAssetEditLocation` / `thunkSetPosEntryEditLocation`; the
  item is written on Save from its editor. The marker's feature id is the item uuid, and
  `AssetMarkers` / `PosEntries` draw the open session under that same id (`PosEntries` through
  `useMapPosEntries`, which overlays the draft on the editor map only).
- **`thunkUpdateMapDirective`'s 200 ms delayed start is cancellable** (`cancelPendingMapDirective`),
  a newer request replaces an unfired one, and an asset or posEntry directive only fires if its edit
  session is still open.
- **Endpoint pinning** (traverse/walkback): first/last coords are pinned to the neighbouring
  station/lander. `Modify` `condition`/`deleteCondition` block grabbing/deleting endpoint vertices
  within `ENDPOINT_PIXEL_TOLERANCE` (10px, matches OL default); the vertex style hides the
  drag-anchor on pinned endpoints; a `restoreEndpoints` "change" listener re-pins as a safety net
  (guarded against re-entrancy). Measurements are free-form (endpoints movable).
- **Throttled local preview** (100ms) on geometry "change" during a drag. Traverse and
  walkback thunks use `preview: true` to update client-only geometry and terrain profiles.
  Measurements compute distances/bearings synchronously into `upsertMeasurement`.
  `modifyend` cancels the trailing throttle tick and commits the final geometry to Automerge.
  Elevation/slope arrays stay outside Automerge and are fetched from the server database cache.
- **Cancel restores the pre-edit path, it does not reset it.** Because completed drags are committed on release, `cancelEditPolyline` must write the path back. The pre-edit snapshot lives in
  `state.map.originalPoints`, captured by the panel that starts the edit (traverse `path` /
  station `walkbackPath`) immediately **after** dispatching `thunkUpdateMapDirective`, since that
  thunk synchronously nulls any previous directive and a null directive clears the snapshot.
  `InteractionManager` reads the snapshot through a ref so that setting it can't tear down the
  in-progress `Modify`, then replays it via `thunkDocUpdateTraverse`/`thunkDocUpdateWalkback` and
  clears the directive. With no snapshot the path is left untouched. Collapsing to a straight
  start→end line is the distinct **Reset Path** action (`thunkDocReset*`), which clears the
  snapshot first.

> **The edit-drag detach hazard (recurring).** While a line feature is under OL `Modify`, any
> `feature.changed()` fires OL's internal `handleFeatureChange_`, which **clears `dragSegments_`
> and detaches the drag**. Because `reconcileFeatures` calls `feature.changed()` on any
> geometry/prop change, `TraverseLines`, `WalkbackLines`, and `MeasurementLines` all set the
> feature's **geometry to `null` and withhold per-tick props** (segment bearings/distances) while
> their feature is being edited. The stale withheld props linger (merge-not-replace, §4), so the
> style functions **deliberately ignore** the stale arrays during editing and recompute live. If
> you touch any of these three behaviors or the reconciler, preserve this dance.

Every interactive behavior computes `editActive = !!mapDirective` and disables its own
click/hover/drag while any directive is active, so reference features stay visible but
non-interactive — the edited item is manipulated only by `InteractionManager`.

---

## 7. Layers, tiles & presets (`TileLayers`)

`TileLayers.tsx` owns ALL raster/vector/PMTiles/COG data layers. It computes the desired set via
`getLayersToShow()` and reconciles into `activeLayersRef` (keyed by sublayer uuid).

- **Data source:** layers, sublayers, presets, and folders all live in the mission Automerge doc
  (`mission.layers`, `.sublayers`, `.presets`, `.folders`) and are read with
  `useMissionDocSelector`. Only `selectedPresetUuid`, `presetPreviewTime`, and folder UI state
  (`interface.foldersInterface`, keyed by folder uuid) are in Redux. Preset edits write to the
  doc directly, so they reach the map on the next doc change.

- **Data layers use NEGATIVE z-indices** (`-(index+1)`, index 0 = top of the UI list) so they
  always sit below every feature layer (z ≥ 0). `getLayersToShow` returns UI order (index 0 = top
  of panel); the caller inverts for zIndex.
- **Preset hot-swap:** on `selectedPresetUuid` change, ALL layers are torn down
  (`clearVisualStyle` + `removeLayer`) and rebuilt from scratch. Preset switching is expensive and
  can flash. Also clears tracking if the `map` instance itself changed (old layers belong to a
  disposed map).
- **Custom tile grid only for `projIsCustom` (non-Mercator).** Mercator missions must use the
  default EPSG:3857 grid — their `projBounds`/`projOrigin` are in degrees, not meters, and would
  produce an invalid grid.
- **PMTiles vector-tile sources are attached asynchronously** (`attachPmtilesSource` reads archive
  metadata + builds the tile grid) after the layer is created, to avoid blocking initial render. A
  blank vector-tile layer usually means that async step failed — check the console warns.
- **COG layers** are detected by `.tif`/`.tiff` path extension (no `type: "cog"` in the schema
  yet) → `createCogLayer` (`WebGLTileLayer` + `GeoTIFF`).
- `map.render()` is called after reconcile to force tile loading on initial mount (OL may not
  schedule it otherwise before the first paint).
- Layer factory lives in `utils/layers/layerFactory.ts` (`createOlLayer` / `createCogLayer` /
  `buildVectorStyleFn`). Note two different `buildTileGrid` functions exist (`layerFactory` vs
  `parsers/esriPMTiles`) — import carefully.
- **GeoJSON `dataProjection` is resolved per document**, not hardcoded. `createVectorLayer`
  installs a custom `VectorSource` loader that fetches the file and asks
  `utils/parsers/geojsonProjection.ts` whether it is lon/lat or already in the mission's own
  projected metres (embedded `crs` member first, whole-document coordinate bounds as the
  fallback). A malformed document or an unrecognized projected CRS **fails the load** rather
  than being reinterpreted as `EPSG:4326`.
- **GeoJSON load failures are not retried on render.** OL's failure callback re-renders the
  layer, so the loader leaves the failed extent marked as loaded. A 4xx response, malformed
  JSON, or an unrecognized projection fails once and stays empty until the layer is rebuilt.
  Network errors and 5xx/408/429 responses free the extent after a backoff (2 s doubling to
  60 s, reset on success) so the next render refetches.
- **Draggable data-layer labels.** Two flavours, both styled by `utils/styles/gazetteerLabels.ts`
  and both marked with the layer property `movableLabels`:
  - _Gazetteer/nomenclature_ — matched by sublayer name (`isGazetteerSublayer`) or by
    property-sniffing the loaded features (`isGazetteerFeatures`). The whole layer renders as
    label images; name-matched ones use a plain `VectorLayer` (not `VectorImageLayer`) so
    Translate hit-tests the live frame.
  - _Feature_ — for per-feature-coloured polygon/line classes, `createFeatureLabelAnchors`
    appends a synthetic Point anchor per feature (`featureLabel: true`) and flags the layer
    `featureLabels`; the source feature's inline text is suppressed via
    `hasMovableFeatureLabel`.
    `TileLayers` owns the `ol/interaction/Translate` for both (skipped on the minimap and while
    an edit directive is active, same rule as `MarkerLabels`). Dragged positions are **not**
    persisted — they reset on preset switch or reload.
- **TMS Y-flip** has two branches: custom tileGrid flips Y manually via
  `getFullTileRange(z).maxY - y` (the `{-y}` URL template does NOT work with custom grids);
  default grid uses `url.replace("{y}", "{-y}")`. A broken TMS layer usually means missing/misbuilt
  `projConfig`.
- **Visual styles** (opacity/filters/blend) applied via `utils/visualStyleApplicator.ts`. Multiple
  layers share one `ol-layer` canvas, so CSS on the DOM canvas is forbidden — filters/blend go
  through `prerender`/`postrender` (`ctx.save()`/`ctx.restore()`). If `postrender` doesn't fire or
  its context is null, the `restore()` leaks state to sibling layers. Opacity uses native
  `layer.setOpacity()`.
- Time-based sublayers: `getLayersToShow` → `resolveTimePath` → a time layer is **silently skipped**
  when the map time moves out of the manifest bounds. Active time comes from `useMapDateTime()`
  (priority: preset preview time → selected EVA datetime → first time-based sublayer datetime).

---

## 8. Styling

All OL `Style`/`StyleFunction` objects live in `utils/styles/` — **never inline in a component**.

**Golden rule: never `new Style(...)` inside a style function** — it allocates every frame. Cache
outside. The style builders each keep a `Map` cache; know its **key**, because a bug often means
a cache key omits a varying input:

- `markers.ts` (`buildStation/Poi/Action/Asset/LanderStyleFunction`): keyed by emoji + selection
  (+ in-progress; assets: + whether the selection outline shows, i.e. selected with no radius). **`iconSize` is NOT in the key** — it's captured at builder-creation time, so a
  size change requires rebuilding the whole builder, not re-calling it. Selected marker →
  `zIndex 9999`; dashboard in-progress stations get a green ring (triggered by
  `config.station.hoverable === false`).
- `markerLabels.ts` (`createMarkerLabelStyle`): caches one rendered text-box canvas **per
  label feature** (a `WeakMap<Feature, …>`), redrawn only when
  `name-labelType-fontSize-fontWeight-dpr` changes. Crew-position labels change text every PET
  second ("04m17s ago / EV1 (T)"), so the cache holds only each feature's current canvas, and the
  WeakMap frees a removed feature's canvas.
  Draws a dashed black+white connector from label to
  anchor (skipped when the label is within 2px of the anchor). Opacity applied via `Icon.opacity`,
  not baked.
  Asset labels take per-mode colors/font size/weight from
  `MODE_CONFIGS[mode].asset` (passed to the builder by `MarkerLabels`); without it they fall
  back to the hard-coded `asset` `LABEL_COLORS` entry.
- `polylines.ts`: module-level `baseStyleCache` for traverse lines (keyed
  `color|weight|selectedWeight|isSelected`) + `arrowCache` for chevron SVG data-URIs. Selected
  "glow" only pushed when `selectedWeight > 0` (dashboard/minimap set it to 0 = no emphasis).
  Measurement style hardcodes label colors and ignores stale segment arrays while editing.
- `uncertaintyRadius.ts` (`buildUncertaintyRadiusStyleFunction`): asset and crew position radius circles,
  filled in `getAssetRadiusColor` / `getPosEntryRadiusColor` with no stroke; the selected item
  (`assetUuid` or `posEntryUuid` feature property) gets a white stroke instead of a marker outline.
  Null colors use default blue for assets and dark yellow for positions. Keyed by color + selection.
- `posPath.ts`: style cache is **cleared wholesale when size > 500** (crude cap). Has its own
  duplicate `arrowCache`.
- `gazetteerLabels.ts` (`createGazetteerLabelStyle(style, dataLayer)`): draggable data-layer
  labels (see §7). Two per-builder caches — the label image keyed `name|colors|dpr`, and the
  composited label+tether image additionally keyed by the **rounded pixel** offset to the original
  location (stable while panning, recomputed per zoom step; cleared wholesale past 500).
  Both the plain and the tethered image anchor on the label's bottom-centre so a label
  doesn't shift the instant it's dragged. Honours `showLabels` opt-out style
  (`=== false` hides; undefined shows), matching `buildVectorStyleFn`. The font size comes
  from `dataLayer` (see §10) and is **not** in either cache key — it's captured at
  builder-creation time, so a size change means rebuilding the builder.
- `grid.ts` (`createGridLineStyles`, `createGridLabelStyleFn`): grid line styles built once per
  render (seams heavier), and a label `Style` cache keyed by text and centring, cleared past 2,000
  entries. Style and font size are captured at builder-creation time.
- `emojiRenderer.ts`: unbounded canvas cache keyed `emoji-size`. A failed lander SVG load caches a
  **blank** canvas permanently (sticky failure until cache clears). Emojis with a Fluent emoji SVG
  (`getFluentEmojiSvg`, served by the `aegis-fluent-emoji` Vite plugin) return a canvas with the system font glyph
  already drawn, so the marker is never blank; the SVG replaces it (with the same drop shadow) once it loads,
  and a failed load keeps the glyph. Either way `subscribeToFluentEmojiSvgLoads` listeners fire, and `MapProvider` subscribes
  each map to call `map.render()`. Style caches can keep the canvas because it is filled in place.

`utils/labelLayout.ts` computes overlap-based opacity for the shared label layer. Priority:
lander 0 > station 1 > poi 2 > action 3 > pos 4 > asset 5 (lower = higher priority, always opaque,
drawn on top, dims lower-priority overlaps via point-sampled union coverage).

---

## 9. Z-index / layer ordering

`utils/zIndex.ts` (`Z_INDEX`, higher = on top). **These are feature-LAYER z-indices**, distinct
from feature/style zIndexes hardcoded in style files (e.g. `9999` for a selected marker, 100/150/200
for labels).

```
data/tile layers  : negative (managed by TileLayers, below everything)
CIRCLES           : 6
GRID_LINES        : 7
GRID_LABELS       : 8
POLYLINES         : 10   (traverse / walkback / measurement share this)
LANDER            : 11
ACTIONS           : 12
STATIONS          : 14
POIS              : 15
ASSETS            : 16   (asset markers; radius circles use CIRCLES)
HOVER             : 18
SELECTION         : 19   (also BigMapBoundsBox)
POS_ENTRIES       : 20   (POS paths)
PLACE_LABELS      : 21   (MarkerLabels)
POS_MARKERS       : 23   (POS markers, above paths + labels)
TIMELINE_ASTRONAUT: 28
```

Gaps (4–5, 9, 13, 17, 22, 24–27) are intentional insertion room. The `ol/Overlay` DOM node
for the timeline astronaut renders above all vector layers regardless.

---

## 10. Mode config

`utils/modeConfig.ts` → `MODE_CONFIGS[mode]` (mode from `useMapContext()`). Same rendering
algorithm everywhere; only the numbers/flags differ per mode. Behaviors read from it rather than
branching on mode. Sections: `map`, `lander`, `station`, `asset` (markers + label styling),
`circle`,
`traverse`, `markerLabel`, `pos`, `grid`, `scaleBar`, `dataLayer`. Notable flags that gate behavior:

- editor: fully interactive; `station.zIndexOffset: 2000`; draggable/hoverable stations.
- dashboard: larger icons and label fonts throughout, `tooltipOpacity 0.65`, `hoverable: false`
  (→ in-progress green ring), `traverse.selectedWeight: 0` (no selection glow).
- minimap: `map.interactive: false`, tooltips off, no bearings/distances, `pos.drawPathWeight: false`,
  `grid.labelsEnabled: false`, `dataLayer.labelsEnabled: false`, `asset.show: false` (no asset
  markers or uncertainty circles).
- report: non-interactive (no label drag in `MarkerLabels` / `TileLayers`, no hover labels),
  `asset.includeHidden: true` (placed assets hidden by their own or folder flag still draw),
  `grid.alwaysVisible: true` (grid and labels draw even when the preset hides them, still using
  the preset's grid style). Every other mode has both flags false.

Canvas labels use mode-specific font sizes. The scale bar and coordinate readout share
`mapReadoutText` in `mapOverlays.module.css`.

`dataLayer` (`DataLayerConfig`) is the one section consumed outside the behavior components:
`layerFactory` takes it on `LayerFactoryInput` and as the 2nd arg of `buildVectorStyleFn`, and
`gazetteerLabels` takes it as the 2nd arg of `createGazetteerLabelStyle`. Those modules are pure
and have no `MapMode`, so `TileLayers` reads `MODE_CONFIGS[mode].dataLayer` and threads it
through. `labelsEnabled: false` suppresses **all** data-layer text — gazetteer place names,
feature label anchors, and inline feature labels — which is what keeps the minimap uncluttered.

POS path line weight is `pos.drawPathWeight` (editor 2px, dashboard 5px, minimap `false` = off).

POI and Action markers **reuse the `station` config** (iconSize, clickable, hoverable, draggable).

---

## 11. Overlays

`overlays/MapOverlays.tsx` is a React UI subtree positioned over the canvas (**not** `ol/Overlay`):
eyeball menu (`map-menu.tsx`), preset selector (`map-menu-preset.tsx`), follow menu (dashboard),
`ScaleBar`, `MouseCoordinateDisplay`, sun/earth compass (`map-sunearth.tsx`), and the Rex Menu
launcher (crosshair icon, shown only while the Rex Menu widget is minimized).

**Rex Menu (editor only) is a dockview floating group, not a map overlay.** Its dockview wiring
(panel components, tab/header-action components, and the `useRexMenuDockviewPanel` hook that
creates/removes/shows/hides it) lives in `overlays/rex-menu.tsx`, not in `MissionDockviewLayout`.
`MissionDockviewLayout` (`src/components/interface/dockview/`) just calls the hook and spreads
`rexMenuComponents`/`rexMenuTabComponents` into its own dockview config. The widget is created
once a mission is loaded and stays available in every section, with or without a selected REX.
It holds two non-closable tabs:

- **Positions** — `MapPositionMenu` (`map-menu-pos.tsx`, with `map-menu-pos-editor.tsx` and
  `map-menu-pos-table.tsx`): the same toolbar / editor / table design as Assets, reusing the Assets
  CSS module and `RowMenu`, for the selected REX's entries. Both editors copy externally set location, radius, and PET
  into their field text during render with `useSyncFieldTextWithEditValues`, exported from the asset
  editor. Add Position (running REX + mission edit
  permission) opens a draft at the REX's current PET, prefilled with the latest-created entry's
  types, source, radius, and color, and starts map placement. The editor holds type and source
  toggles, uncertainty radius + color, typed coordinates / Place on Map, and an editable PET; Save
  writes one change. The table has no folders: each pos type's newest entry (by PET) is pinned in a
  Latest group, everything else is in a collapsible Earlier group, both newest-first by PET, with
  `#` counting up from the oldest. Rows show PET, types, coordinates, and source; the expanded
  details add radius, elevation, lander distance, and walkback duration. A session whose REX is no
  longer selected, or whose entry was deleted, is cancelled. With no REX selected, or a selected REX
  missing from the mission doc (e.g. the EVA dropdown just switched back to As Planned), it shows
  "Select a REX to see positions." — guard on `!selectedRex` before dereferencing anything off it.
- **Assets** — `MapAssetsMenu` (`map-menu-assets.tsx`, with `map-menu-assets-editor.tsx` and
  `map-menu-assets-table.tsx`): Add Asset / Add Folder toolbar, the asset editor (one Redux edit
  session in `state.asset.inEdit`, written to `mission.assets` in one change on Save), and one
  folder-aware table (`colgroup`, folder header rows over their own `tbody` drop targets, root
  rows last). Mutations need mission edit permission and a live connection. An
  asset marker click (`thunkJumpToAsset`) restores the widget, asks for this tab via
  `state.asset.assetsTabRequestId`, expands the folder, and selects the row without changing the
  section. The Assets visibility toggle and asset/folder visibility thunks cancel positioning
  directly while keeping the draft. `AegisMapEditor` discards the in-edit session on unmount.
  Editor fields are `InLineEditInput` / `TextArea` from `globalFields.tsx` validated only by
  `formValidators` (coordinates use the live coordinate-entry check); there are no separate
  asset-level validators and `thunkSaveAssetEdit` does not revalidate. Each field writes only
  valid text to `inEdit.values`; the editor keeps every field's displayed text in local state so
  Save stays disabled while any field holds invalid text. The Save tooltip shows the first
  non-coordinate field error; coordinate errors show under the Position field. Coordinates are
  parsed and committed on blur, Enter, and Save, not on every keystroke.

Dockview owns drag (via the tab bar's empty space) and resize. Dockview clamps floating-group
drag and resize only to its `.dv-floating-overlay-host` element, which it sizes (inline styles) to
the whole layout, including the left/right/bottom panels; dockview-core has no resize hook to
intercept. `MissionDockviewLayout`'s layout-change watcher therefore writes the map panel's rect
into `--floating-overlay-host-*` CSS variables, and `missionDockviewLayout.module.css` applies
them to the host with `!important`. That confines every floating widget (Rex Menu and Map Item
Visibility) to the map for both drag and resize. Floating `x`/`y` values are therefore relative to
the map's top-left corner, not the dockview root. A minimize button in the group's header actions
(`RexMenuHeaderActions`, also in `rex-menu.tsx`) sets `state.interface.rexMenuIsMinimized`, which
hides the group with `group.api.setVisible(false)` (content stays mounted, so in-progress state
survives) and shows `RexMenuLauncher` in `MapOverlays`; clicking the launcher restores it. The
tabs use a custom `nonClosable` tab component.

The widget prefers a 325 by 165 minimum size, capped to the available map area so narrow
layouts keep its minimize control and neighboring panels reachable. CSS enforces the resize
minimum on `.dv-resize-container:has(...)` in `missionDockviewLayout.module.css` because
Dockview's `setConstraints` only affects docked panels. Initial and repositioned bounds in
`rex-menu.tsx` also stay within the map area.

It is re-anchored to the top-right of the map whenever the map area's bounds change (e.g. the
right panel opens/closes, which happens automatically on REX selection) via
`repositionRexMenuPanel`, called from `MissionDockviewLayout`'s layout-change watcher. Dockview has no public API to move a floating group's x/y in place, so this
removes and recreates the two panels at the new bounds, preserving which tab was active and
whether the widget was minimized. The no-op check compares the new bounds against the bounds it
last _requested_ (a module-level `lastAppliedRexMenuBounds`, pure function of the map bounds), not
against the widget's rendered DOM `boundingBox` — dockview's own floating-group clamping doesn't
always render exactly what was requested, so a rendered-bounds comparison can permanently fail to
match and recreate the widget on every layout event forever (removePanel/addPanel re-fire
`onDidLayoutChange`, which calls this function again), hanging the tab the moment a REX is
selected. Without this, the widget's position is only computed once at
creation time, and (since the right panel's own resize effect runs in a separate React effect
that fires after the widget's creation effect) it ends up anchored assuming the map is wider
than it will actually be once the right panel finishes opening — landing on top of the right
panel instead of to its left. The "Map Item Visibility" floating panel
(`map-menu`) follows the same split — its dockview wrapper, sizing, and open/close hook
(`useMapMenuDockviewPanel`) live in `map-menu.tsx` alongside `MapMenuPanel`/`MapMenuLauncher`.
Floating groups mount in `.dv-floating-overlay-host` (outside `.dv-dockview`), so their tab theme
variables are set on that element. Docking into other areas still requires removing the layout's
`disableDnd`/`locked` settings and the main panels' `no-drop-target` locks.

The sun/earth compass azimuths come from `useSunEarthAzimuths()`. Settings belong to
the selected EVA and are edited below EVA Start Time in its info panel. Calculation is
the default and requires the lunar radius (1737400 m), a valid EVA start date, and a lander
location. Directions are rotated from true north to map-up. The map compass follows timeline
hover for the selected EVA and returns to its start time on leave; the EVA info panel stays
at the EVA start time. The compass tooltip always shows the EVA start time, including during
timeline hover. Layer dates and preset preview times do not change these directions.
Manual mode uses the EVA's
`sunAzimuth`/`earthAzimuth`. Both bodies are always present; unavailable values are greyed
out and hovering or focusing the compass explains why.

Distinct from these, `ol/Overlay` (a real DOM node anchored to a coordinate) is used for the
**timeline astronaut** (`TimelineAstronaut`), which shows the same astronaut SVG as "EV*" POS markers (an X emoji on measurement hover). POS markers are **not** overlays — they are vector
features on `posSource` styled by `buildPosMarkerStyleFunction` (stacked posType icons + color
bars), so they hit-test, edit, and z-order like every other marker (see §12 PosEntries).

Overlay gotchas:

- Dashboard menus are hover-gated (mouseenter/mouseleave on `map.getTargetElement()`); if the
  target element isn't ready when the effect runs, listeners silently don't attach.
- `MouseCoordinateDisplay` needs BOTH `config.map.showMouseCoords` (editor) AND the eyeball toggle.
  It converts through the memoised map projector (formatter memoised per grid system), coalesces `pointermove` with
  `requestAnimationFrame`, and only sets state when the formatted text changes. The Earth scheme
  tag is stored with the formatted string, and a scheme switch reformats the last pointer
  position, so the string and tag never disagree (the pointer is usually over the menu then).
  The readout is Roboto Mono so the box doesn't resize as the digits change; the scheme tag is
  pinned to the right edge.
- `ScaleBar` measures ground resolution at the view centre using the projection and mission
  radius and updates while the view moves. It sits in the bottom-left corner.
  `MODE_CONFIGS[mode].scaleBar` sets its font scale, bar thickness, and whether intermediate ticks
  are labelled;
  the dashboard and minimap use 2× text, a thicker bar, and label only the total length.

---

## 12. Behavior component reference

| Component            | Owns                                                                      | Mode        | Reconciler                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------- | ----------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TileLayers`         | all data layers (neg z) + label Translate                                 | all         | layer-level                        | preset hot-swap, async PMTiles, COG by ext, per-document GeoJSON CRS, draggable gazetteer/feature labels                                                                                                                                                                                                                                                                                                                                                                                                |
| `Grid`               | own line + label layers                                                   | all         | rebuild on view move               | resolved server-file/dynamic LGRS source; dynamic LGRS = `createLgrsRenderPlan` (`@bfeist/planetary-grid-reference/grid`) for the mission's grid system: box tier per region (LTM/LPS, UTM/UPS) or, Moon only, the zone-framework tier when zoomed out; seams (zone edges, band parallels, UTM/UPS limits) stroked heavier, hard caps coarsen spacing; label `Style`s cached by text (`utils/styles/grid.ts`); dashboard publishes its spacing with `systemKey` (null in zone tier), minimap mirrors it |
| `Circles`            | own circle layers                                                         | all         | **full rebuild** each change       | dashed altColor = 2× layers; dupes station visibility logic                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TraverseLines`      | shared `traverseSource`                                                   | all         | ✅                                 | geodesic bearings/distances; edit-drag detach dance                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `WalkbackLines`      | shared `walkbackSource`                                                   | all         | ✅                                 | feature id `walkback-${uuid}`; edit-drag dance                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `MeasurementLines`   | shared `measurementSource`                                                | editor      | ✅                                 | edit-drag dance; new measurements spawn at viewport thirds                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `StationMarkers`     | shared `stationSource`                                                    | all         | ✅                                 | dashboard in-progress green ring; drag = selected only                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `PoiMarkers`         | shared `poiSource`                                                        | all         | ✅                                 | selected POI always shown; `source.changed()` repaint                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ActionMarkers`      | shared `actionSource`                                                     | all         | ✅                                 | shown only when parent selected + eyeball on; STM (v2) action label built from the definition via `getActionDisplayName` (not `action.name`)                                                                                                                                                                                                                                                                                                                                                            |
| `LanderMarker`       | own source                                                                | all         | single feature `"lander"`          | disabled mid-edit (sits on traverse endpoint)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MarkerLabels`       | shared `labelSource`                                                      | editor/dash | layout pass                        | single overlap-dim + drag-reposition system; freezes PET during drag; action labels use `getActionDisplayName` (STM v2 → built from definition); `runLayout` writes a feature prop/geometry only when the value actually changed and calls `layer.changed()` only when it mutated something — otherwise each PET second repaints every label (§13.5)                                                                                                                                                    |
| `PosEntries`         | shared `posSource` (markers) + `posPathSource` (paths) + own radius layer | all         | ✅ markers / rebuild paths + radii | every section while a REX is selected; newest-first by PET; epsilon egress skip; keeps the edited/in-edit entry visible; uncertainty radii for drawn markers (no ids, `CIRCLES` z-index)                                                                                                                                                                                                                                                                                                                |
| `AssetMarkers`       | shared `assetSource`                                                      | all         | ✅                                 | `getVisibleMapAssets` is the one visibility rule (also radii/labels); draws nothing when `MODE_CONFIGS[mode].asset.show` is false (minimap); editor draws the in-edit asset under the asset's id; click → `thunkJumpToAsset`                                                                                                                                                                                                                                                                            |
| `AssetUncertainty`   | own radius-circle layer                                                   | all         | **full rebuild** each change       | filled polygons in `getAssetRadiusColor`, no stroke unless selected; gated by `asset.show` like AssetMarkers (minimap: off); no ids, not interactive; zero radius draws no circle                                                                                                                                                                                                                                                                                                                       |
| `InteractionManager` | active Translate/Modify                                                   | editor      | —                                  | one interaction at a time; auto-cancel-on-navigate                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `HoverHighlight`     | own source                                                                | editor      | —                                  | clones hovered geometry; POS resolved from REX (not vector)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `SelectionHighlight` | own source + auto-pan                                                     | editor      | —                                  | one target via priority chain; pans only outside viewport & not mid-edit                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TimelineAstronaut`  | `ol/Overlay`                                                              | editor      | —                                  | `getCoordinateAt(fraction)`; `percentElapsed === 0` is valid                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `FollowMode`         | drives `view.fit()`                                                       | dashboard   | —                                  | sorts pos entries newest-first (documented fix); publishes `bigMapExtent`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AutoFitBounds`      | drives `view.fit()`                                                       | minimap     | —                                  | fits objects + dashboard box                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `BigMapBoundsBox`    | own source                                                                | minimap     | rebuild                            | draws dashboard viewport box                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

> **Grid density is owned by the dashboard.** After each rebuild the dashboard `Grid` publishes the
> line + label spacing it used (in projection metres) to `DashboardBoundsProvider`; the minimap
> `Grid` uses that spacing in place of its own auto/fixed calculation, so the bounds box contains
> as many grid lines as the dashboard shows. The editor map has no provider and is unaffected.
> When the minimap needs more room, it coarsens to a compatible interval with at least 3 pixels
> between lines. This keeps the minimap lines aligned with the dashboard grid. Dynamic grids use
> the grid system's box spacings: 10 m, 100 m, 1 km, and 25 km for LGRS/ACC, and 10 m to 100 km
> for MGRS. `Grid` passes `labelFits`, so auto spacing skips intervals whose labels would not fit
> a cell and labels that do not fit their cell are omitted. Server-file grids use whole index
> strides so their lines and labels stay on the uploaded lattice.

---

## 13. Recurring hazards (checklist when debugging)

1. **Edit-drag detach** — `reconcileFeatures`→`feature.changed()`→OL `Modify` clears `dragSegments_`.
   Traverse/Walkback/Measurement withhold geometry+props while editing. (§6)
2. **Merge-not-replace props** — stale feature props never clear; pass new object references. (§4)
3. **Shared sources** — mutating one affects every sibling map; per-map diffs go in the style fn. (§5)
4. **Style cache keys** — a change to an input not in the key (e.g. `iconSize` in markers) needs
   the builder rebuilt, not re-called. (§8)
5. **Per-tick label churn** — `MarkerLabels.runLayout` re-runs once per second while a REX's PET
   runs. `useRexPetTime` polls every 100 ms, but the PET string has whole-second resolution and the
   setter keeps the previous value when it is unchanged, so `labelInfos` only rebuilds when the
   second changes. `feature.set` and `geometry.setCoordinates` fire a change event on **identity**,
   so writing an equal-but-new `anchorCoord` array (every `toMapCoord` call returns a new array) or
   re-setting identical coordinates repaints _every_ label on the map once a second. Compare values
   before writing, and only call `layer.changed()` when the pass actually mutated something. (§12)
6. **Time-derived label text** — key per-label style caches on the feature, not the text, so a
   label's canvases do not accumulate each PET second. (§8)
7. **lng/lat order & silent `[0,0]`** in coord converters. (§3)
8. **projCode duplicated** in MapProvider vs useCoordConverters. (§3)
9. **Duplicated logic to keep in sync:**
   - Station visible-set: `StationMarkers`, `Circles`, `MarkerLabels`.
   - POS latest/filter/egress-skip: `PosEntries` (epsilon `1e-7°`) vs `MarkerLabels` (exact float
     equality — **known inconsistency**).
   - Pos-entry ordering: "latest" means newest PET (`orderPosEntriesNewestFirst` /
     `getLatestPosEntriesByType` in `utils/posEntries.ts`), shared by `PosEntries`,
     `MarkerLabels`, `FollowMode`, and the Positions table; `AutoFitBounds` does **not** sort
     (candidate stale-tracking bug).
10. **"First running REX" assumption** in `FollowModeProvider`, `MapFollowMenu`, `map-menu` —
    mismatches with "selected REX" used elsewhere. `useRexPetTime` takes an optional `rexUuid`;
    `MarkerLabels` passes the selected REX so POS label ages work for stopped REXes.
11. **Effects that reset user state** on REX/source change: `map-menu` sourceUuids reset,
    `map-menu-pos` cancelling the position edit session when the selected REX changes — can
    clobber in-progress edits/selections.
12. **Custom vs Mercator tile grid** — Mercator must use default EPSG:3857 grid. (§7)

---

## 14. Tests

```bash
npm run test:vitest            # Unit — src/tests/vitest/map/ (pure utils: reconciler, coord
                               #   converters, layer factory, parsers, styles, layout, ...)
npm run test:vitest:browser    # Browser mode — src/tests/vitest-browser/map/ (one file per
                               #   behavior + integration + screenshot tests)
```

Nearly every behavior and util has a matching test file (`Foo.tsx` → `Foo.browser.test.tsx` or
`foo.ts` → `foo.test.ts`). Add/update the matching test with any change. Shared OL test helpers
live in `src/tests/vitest/map/helpers/` (`createTestCoordConverters`, `registerTestProjections`,
test constants) and `src/tests/vitest-browser/map/helpers/`.

After changes, run the full gate: `npm run test:all` (lint → tsc → build → vitest → browser).
