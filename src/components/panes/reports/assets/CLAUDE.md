# Assets Report

The **Assets** tab of the Reports pane (`reports-page.tsx`, tab key `"assets"`). Like every
report tab, it is mounted only while active, so leaving the tab and returning rebuilds the page and
the map capture from the current mission document and selected preset. The Reports pane exists
only for missions on the v2 action system (`getPaneTypes`).

## What it shows

- **Header:** selected map preset name (`state.preset.selectedPresetUuid`, "None" when unset),
  placed and not placed counts, and the **Export PDF** button.
- **Map image:** a static JPEG from the offscreen `AegisMapReport` (see the map architecture doc,
  "Report map capture"). It draws the selected preset's layers, the grid (always on), and every
  placed asset with its radius and name label, including assets hidden by their own or their
  folder's visibility flag. Stations, POIs, traverses, actions, crew positions and the lander are
  not drawn. With no placed assets the map is not mounted and a message is shown.
- **Placed:** a table of every asset with a location, sorted with `compareByName` (the Assets
  table's order): name and icon, a "Hidden on map" / "Folder hidden on map" note, location in the
  mission grid (`formatCoordinateEntry`) plus lat/lng, elevation, radius, EVA / REX of the PET's
  source REX (as-planned EVA name via `getAsPlannedEvaFromRefUuid`), PET, last edited (UTC), notes.
- **Not placed:** a minor, comma-separated list of names.

`getAssetReportGroups(mission, coordinateContext)` builds the rows (`AssetReportRow` /
`AssetReportGroups` in `src/typings/asset.d.ts`). Assets have no placement timestamp; "when" is
the PET, its EVA/REX, and `updatedAt`.

## Map freshness

`mapInputsKey` (preset uuid plus each placed asset's uuid, name, icon, color, location and radius)
marks the image "Updating map…" and disables Export until the next capture arrives. It is also
passed to `AegisMapReport` as `refreshKey`, which forces a render, so a change that alters nothing
on the canvas still ends the updating state.

## PDF export

`buildAssetReportPdf` loads `jspdf` with a dynamic import (kept out of the main bundle) and writes
US Letter landscape pages: page 1 has the title, mission, preset, generation time (UTC), counts and
the map image (or a message when there is none); the following pages have the placed table (header
repeated on each page, emoji icons drawn as images via `renderEmojiToCanvas`) and the not placed
names in small grey text. The download is `${missionName}_assets_report.pdf`, delivered with the
same anchor + object URL pattern as the mission JSON export, so `mission.captureDownload` can
intercept it in tests. jsPDF's built-in Helvetica covers only the Windows-1252 character set;
characters outside it (for example CJK text in asset names) do not render correctly in the PDF.

## Tests

- `src/tests/vitest-browser/behavior/assetsReport.browser.test.tsx` — grouping, row values, report
  map contents (only asset markers/labels plus grid lines), recapture on change, freshness after
  leaving the tab and changing preset and assets, and PDF contents.
- `src/tests/vitest/utils/assets.test.ts` — `getVisibleMapAssets` with `includeHidden`.
