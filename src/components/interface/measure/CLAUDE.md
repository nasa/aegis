# Measure Tool — Claude Code Context

The measure tool is the "Measurements" tab of the bottom panel (the other tab is the EVA
timeline). It draws temporary measurement lines on the editor map and a terrain profile graph
for the selected one.

## Data

- Measurements are **Redux only** (`state.measure`, `Measurement` in `src/typings/store.d.ts`).
  They are not in the mission Automerge document, are not shared with other users, and are lost
  on reload. Changing their shape needs no migration.
- `thunkAddNewMeasurement` creates one (two-point path, random color, `traverseRate: null`).
  `thunkUpdateMeasurementPath` recomputes distances/bearings and refetches the terrain profile.
  It spreads the existing measurement, so fields such as `color` and `traverseRate` survive path
  edits.
- Map drawing and editing live in the map behaviors (`MeasurementLines`, `InteractionManager`);
  see `src/components/interface/map/CLAUDE.md`.

## Components

| Component                                  | Role                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `Measure` (`measure.tsx`)                  | Panel layout, Paper.js canvas setup, graph layout values (`initMeasurePaperRefs`)        |
| `MeasureTabs` (`measure-tabs.tsx`)         | One tab per measurement, add/remove, and the selected measurement's traverse rate input  |
| `MeasureHoverValues` (`measure-hover.tsx`) | Left-column value list (totals and values under the pointer)                             |
| `measure-drawing.tsx`                      | Paper.js drawing: axes, time axis, elevation profile, slope bands, segment labels, hover |

The EVA timeline's expanded traverse profile also draws with `initMeasurePaperRefs` and the
`measure-drawing.tsx` functions, so changes here affect both graphs; see
`src/components/interface/timeline/CLAUDE.md`. `drawMouseHover` takes the hovered item type
(`"measurement"` or `"traverse"`) to choose which map hover to dispatch.

## Traverse rate and time

- Each measurement has an optional `traverseRate` (km/h), edited in the tab bar to the right of
  the tabs. Empty means no rate. Values must be greater than 0.
- With a rate, `initMeasurePaperRefs` sets `totalDurationSeconds`
  (`calcPathDurationMins(distances, rate) * 60`) and `pixelsPerSecondX`, and moves the graph top
  down (`drawingTop` 10 → 26) to make room for the time axis. Time is linear in distance at a
  constant rate, so the profile shape does not change.
- `drawTimeAxis` draws `h:mm:ss` ticks along the top edge. The tick interval is the smallest
  entry in `POSSIBLE_TIME_INTERVALS_SECONDS` at least 70 px apart.
- On hover, the time at the pointer is drawn above the graph (bright blue) and the left column
  adds **Tot Time** and **Time** rows. Those rows use tighter padding
  (`measureHoverValueItemCompact`) so the slope key still fits in the fixed 250 px panel height.
- Times are formatted with `hmmssFromSeconds` (`utils/formatting.ts`).

## Tests

- `src/tests/vitest/store/thunks/measurement_thunk.test.ts` — thunks (rate survives path edits).
- `src/tests/vitest-browser/behavior/measurementTerrain.browser.test.tsx` — profile, slope, and
  traverse rate/time workflows through the real panel and map.
- `src/tests/vitest-browser/behavior/measurementLifecycle.browser.test.tsx` — add/select/remove.
