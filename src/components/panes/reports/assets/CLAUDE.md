# Assets Report

The **Assets** tab of the Reports pane (`reports-page.tsx`, tab key `"assets"`). Like every
report tab, it is mounted only while active, so leaving the tab and returning rebuilds the page and
the map capture from the current mission document and selected preset. The Reports pane exists
only for missions on the v2 action system (`getPaneTypes`).

## What it shows

- **Header:** selected map preset name (`state.preset.selectedPresetUuid`, "None" when unset),
  the placed count, and the **Export PDF** button. Unplaced assets are not counted or mentioned.
- **Map image (left):** a static JPEG from the offscreen `AegisMapReport` (see the map
  architecture doc, "Report map capture"), shown at up to 560 px wide. It draws the selected
  preset's layers, the grid (always on), the lander (always on and always in view), and every
  placed asset with its radius and name label, including assets hidden by their own or their
  folder's visibility flag. Stations, POIs, traverses, actions and crew positions are not drawn.
  With no placed assets the map is not mounted and a message is shown.
- **Table (right of the map; wraps below it in a narrow pane):** placed assets sorted with
  `compareByName` (the Assets table's order). Columns: Asset (icon, name, "Hidden on map" /
  "Folder hidden on map" note), Location (mission grid label from `formatCoordinateEntry` over
  lat/lng), Elev., Radius, PET (EVA / REX) (the PET over the as-planned EVA name and REX that
  supplied it), Notes.
- **Show assets not placed** checkbox (local state, off on each mount): appends the unplaced
  assets, also name-sorted, with "Not placed" as their location.

`getAssetReportGroups(mission, coordinateContext)` builds the rows (`AssetReportRow` /
`AssetReportGroups` in `src/typings/asset.d.ts`). Assets have no placement timestamp; "when" is
the PET and its EVA/REX.

## Map freshness

`mapInputsKey` (preset uuid, lander location, and each placed asset's uuid, name, icon, color,
location and radius) marks the image "Updating map…" and disables Export until the next capture
arrives. It is also passed to `AegisMapReport` as `refreshKey`, which forces a render, so a change
that alters nothing on the canvas still ends the updating state.

## PDF export

`buildAssetReportPdf` loads `jspdf` with a dynamic import (kept out of the main bundle) and writes
US Letter landscape pages: page 1 has the title, mission and the map image (or a message when
there is none), with "Map preset: …" in grey subtext right-aligned under it; page 2 onward has the
table with the same rows as the on-screen table (including unplaced assets only when the checkbox
is checked), header repeated on each page and emoji icons drawn as images via
`renderEmojiToCanvas`. Every page has the generation time in the user's local time zone
(`YYYY-MM-DD HH:mm:ss`, no label) in grey in the lower right. The PDF has no asset counts other
than the table title. The download is `${missionName}_assets_report.pdf`, delivered with the same anchor + object URL pattern
as the mission JSON export, so `mission.captureDownload` can intercept it in tests. jsPDF's
built-in Helvetica covers only the Windows-1252 character set; characters outside it (for example
CJK text in asset names) do not render correctly in the PDF.

## Tests

- `src/tests/vitest-browser/behavior/assetsReport.browser.test.tsx` — row values and columns,
  the not-placed checkbox, report map contents (asset markers/labels, the lander, grid lines),
  recapture on change, freshness after leaving the tab and changing preset and assets, and PDF
  contents with and without unplaced assets.
- `src/tests/vitest/utils/assets.test.ts` — `getVisibleMapAssets` with `includeHidden`.
