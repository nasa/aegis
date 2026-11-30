# EVA Timeline — Claude Code Context

The EVA timeline is the "Timeline" tab of the editor's bottom panel (the other tab is the
measure tool, see `src/components/interface/measure/CLAUDE.md`). Both are Paper.js drawings on a
`<canvas>`. Paper.js uses one global project, so only one of the timeline, the expanded traverse
profile, and the measure graph is mounted at a time (`BottomControlPanel` in `side-controls.tsx`).

## Timeline (`NavTimeline`, `timeline.tsx`)

- X-axis is time (`pixelsPerSecondX`) and always fits the whole selected EVA; there is no zoom.
- `processEvaDataFromStore` (`common-timeline.ts`) builds per-sequence-item timing and subdivided
  traverse paths; `initPaperRefs` / `initGraphItemsRef` (`timeline-init.ts`) compute the layout
  and per-item graph data; `timeline-drawing.ts` draws it.
- Clicks and double-clicks are hit-tested against the invisible `graphBkg` rectangles (one per
  sequence item, named with its uuid) at `timelineTop + 1`.
  - Click selects the item (`thunkSelectEVASequenceItem`) or a crew position marker.
  - Double-click on a traverse sets `interface.timelineExpandedTraverseUuid`.

## Expanded traverse profile (`TraverseProfile`, `traverse-profile.tsx`)

- Shown instead of the timeline while `interface.timelineExpandedTraverseUuid` names a traverse in
  the selected EVA's sequence. `BottomControlPanel` clears the value when the traverse is no longer
  in the selected EVA (another EVA selected, traverse removed). "Back to Timeline" clears it.
- Draws the traverse with the measure tool's graph code: `initMeasurePaperRefs` (exported from
  `measure.tsx`) and the `measure-drawing.tsx` functions. X-axis is distance.
- Inputs: the traverse's terrain profile entry (`terrainProfiles.previews` first, then
  `.profiles`) for distances, elevations and terrain slopes, falling back to
  `traverse.pathSegmentDistances`.
- Time axis: `drawTimeAxis` with the traverse's effective rate (`calcTraverseEffectiveRate`:
  traverse rate, else EVA rate, else mission rate). This is movement time only; it does not include
  action dwell time or a manual `traverse.duration`.
- Per segment: distance (and LGRS bearing) under the graph from `drawMeasureSegmentDistances`, and
  elevation change and average grade (`atan(Δelevation / distance)`) at the top of the graph from
  `drawSegmentElevationAndSlopeLabels`. Those top labels are skipped for segments narrower than
  56 px or without two known elevations.
- Hover uses `MeasureDrawing.drawMouseHover(..., traverseUuid, "traverse")`, which dispatches
  `setSequenceHover` with the distance fraction so the map astronaut (`TimelineAstronaut`) follows.

## Tests

- `src/tests/vitest-browser/behavior/evaTimeline.browser.test.tsx` — selection and scrubbing.
- `src/tests/vitest-browser/behavior/traverseProfile.browser.test.tsx` — double-click expand,
  totals, hover distance/time/map marker, back control, and leaving on EVA change.
- `src/tests/vitest-browser/behavior/timelineSlopeLegend.browser.test.tsx`.
