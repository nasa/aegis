import type { FunctionComponent } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { faFilePdf } from "@fortawesome/free-solid-svg-icons";
import dayjs from "dayjs";

import styles from "./assets-report.module.css";
import { Button, Checkbox } from "components/interface/form/globalFields";
import { EmojiRenderer } from "components/interface/emojis";
import { AegisMapReport, type ReportMapCapture } from "components/interface/map/AegisMapReport";
import { useCoordinateEntryContext } from "components/interface/map/hooks/useCoordinateEntryContext";
import { renderEmojiToCanvas } from "components/interface/map/utils/emojiRenderer";
import { compareByName } from "components/interface/map/overlays/map-menu-assets-table";
import { refEqual, useAppSelector } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import { getAsPlannedEvaFromRefUuid } from "store/selectors";
import {
  DEFAULT_ASSET_ICON,
  getAssetFolderUuidByItem,
  getAssetHiddenReason,
  isPlacedLocation,
} from "utils/assets";
import { formatCoordinateEntry, formatLatLng } from "utils/coordinateEntry";
import { hhmmssFromSeconds } from "utils/formatting";
import { clientLogger } from "utils/logging/clientLogger";

const EM_DASH = "—";
/** Location text of a row for an asset without a location. */
const NOT_PLACED_TEXT = "Not placed";

/** Text shown for each hidden reason next to a placed asset's name. */
const HIDDEN_REASON_LABELS: Record<Exclude<AssetHiddenReason, null>, string> = {
  asset: "Hidden on map",
  folder: "Folder hidden on map",
};

/**
 * Split the mission's assets into placed and not placed report rows, each sorted by name the
 * same way as the Assets table.
 */
export function getAssetReportGroups(
  mission: Mission,
  coordinateContext: CoordinateEntryContext
): AssetReportGroups {
  const folders = Object.values(mission.folders ?? {});
  const folderUuidByItem = getAssetFolderUuidByItem(folders);
  const placed: AssetReportRow[] = [];
  const notPlaced: AssetReportRow[] = [];

  for (const asset of Object.values(mission.assets ?? {})) {
    const rex = asset.rexUuid ? mission.rexes?.[asset.rexUuid] : null;
    const rexEva = rex ? mission.evas?.[rex.evaUuid] : null;
    const asPlannedEva = rexEva ? getAsPlannedEvaFromRefUuid(mission, rexEva.refUuid) : null;
    const location = isPlacedLocation(asset.location) ? asset.location : null;
    const row: AssetReportRow = {
      uuid: asset.uuid,
      name: asset.name,
      icon: asset.icon || DEFAULT_ASSET_ICON,
      placed: location !== null,
      gridLocation: location ? formatCoordinateEntry(location, coordinateContext) : "",
      latLng: location ? formatLatLng(location) : "",
      elevation: asset.elevation !== null ? `${asset.elevation.toFixed(1)} m` : EM_DASH,
      uncertaintyMeters: asset.uncertaintyMeters,
      pet: asset.petSeconds !== null ? hhmmssFromSeconds(asset.petSeconds) : EM_DASH,
      evaName: asPlannedEva?.name || EM_DASH,
      // A REX that was deleted after supplying the PET shows its uuid, like the asset editor.
      rexName: rex?.name || asset.rexUuid || EM_DASH,
      notes: asset.notes ?? "",
      hiddenReason: getAssetHiddenReason(
        asset,
        mission.folders?.[folderUuidByItem[asset.uuid]] ?? null
      ),
    };
    (location ? placed : notPlaced).push(row);
  }

  placed.sort(compareByName);
  notPlaced.sort(compareByName);
  return { placed, notPlaced };
}

/** Location cell text: the grid label over lat/lng, lat/lng alone without a grid. */
function getLocationLines(row: AssetReportRow): string[] {
  if (!row.placed) return [NOT_PLACED_TEXT];
  return row.gridLocation === row.latLng ? [row.latLng] : [row.gridLocation, row.latLng];
}

/** PET cell text: the PET over the EVA / REX that supplied it. */
function getPetLines(row: AssetReportRow): string[] {
  return [row.pet, `${row.evaName} / ${row.rexName}`];
}

// ---------------------------------------------------------------------------
// PDF export
// ---------------------------------------------------------------------------

/** US Letter landscape, in points. */
const PAGE_WIDTH = 792;
const PAGE_HEIGHT = 612;
const PAGE_MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;
const TABLE_FONT_SIZE = 8;
const TABLE_LINE_HEIGHT = 10;
const TABLE_CELL_PADDING = 3;
const TABLE_ICON_SIZE = 10;
/** Font size and grey of the subtext under the map and the page footer. */
const SUBTEXT_FONT_SIZE = 8;
const SUBTEXT_GREY = 110;
/** Baseline of the footer, inside the bottom margin below all page content. */
const FOOTER_BASELINE = PAGE_HEIGHT - PAGE_MARGIN / 2;

/** Asset table columns; widths sum to `CONTENT_WIDTH`. */
const PDF_COLUMNS: { title: string; width: number; text: (row: AssetReportRow) => string }[] = [
  {
    title: "Asset",
    width: 140,
    text: (row) =>
      row.hiddenReason ? `${row.name}\n(${HIDDEN_REASON_LABELS[row.hiddenReason]})` : row.name,
  },
  { title: "Location", width: 160, text: (row) => getLocationLines(row).join("\n") },
  { title: "Elev.", width: 50, text: (row) => row.elevation },
  { title: "Radius", width: 45, text: (row) => `${row.uncertaintyMeters} m` },
  { title: "PET (EVA / REX)", width: 135, text: (row) => getPetLines(row).join("\n") },
  { title: "Notes", width: 190, text: (row) => row.notes },
];

/**
 * Builds the Assets report PDF: the mission and map on page 1, then the asset table, with the
 * generation time (the user's local time) in the lower right of every page.
 */
async function buildAssetReportPdf({
  missionName,
  presetName,
  placedCount,
  rows,
  mapCapture,
  generatedAtMs,
}: {
  missionName: string;
  presetName: string;
  placedCount: number;
  /** The rows shown in the report's table. */
  rows: AssetReportRow[];
  mapCapture: ReportMapCapture | null;
  generatedAtMs: number;
}): Promise<Blob> {
  // Loaded on demand so the PDF library is not part of the main bundle.
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });

  // --- Page 1: summary and map ---
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  pdf.text("Assets Report", PAGE_MARGIN, PAGE_MARGIN + 14);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(10);
  pdf.text(`Mission: ${missionName}`, PAGE_MARGIN, PAGE_MARGIN + 32);

  const mapTop = PAGE_MARGIN + 45;
  // Room under the map for the preset subtext.
  const mapMaxHeight = PAGE_HEIGHT - PAGE_MARGIN - mapTop - 14;
  // Bottom edge and right edge of the map (or the message shown instead of it).
  let mapBottom = mapTop + 14;
  let mapRight = PAGE_MARGIN + CONTENT_WIDTH;
  if (mapCapture?.status === "captured") {
    const scale = Math.min(CONTENT_WIDTH / mapCapture.width, mapMaxHeight / mapCapture.height);
    const imageWidth = mapCapture.width * scale;
    const imageHeight = mapCapture.height * scale;
    pdf.addImage(mapCapture.dataUrl, "JPEG", PAGE_MARGIN, mapTop, imageWidth, imageHeight);
    mapBottom = mapTop + imageHeight;
    mapRight = PAGE_MARGIN + imageWidth;
  } else {
    const message =
      mapCapture?.status === "error"
        ? mapCapture.message
        : placedCount === 0
          ? "No assets have been placed, so there is no map."
          : "The map image is not available.";
    pdf.text(message, PAGE_MARGIN, mapTop + 14);
  }

  // Subtext under the map: the preset on the right, a load warning on the left.
  pdf.setFontSize(SUBTEXT_FONT_SIZE);
  pdf.setTextColor(SUBTEXT_GREY, SUBTEXT_GREY, SUBTEXT_GREY);
  pdf.text(`Map preset: ${presetName}`, mapRight, mapBottom + 10, { align: "right" });
  if (mapCapture?.status === "captured" && !mapCapture.complete) {
    pdf.text(
      "Some map layers had not finished loading when this image was created.",
      PAGE_MARGIN,
      mapBottom + 10
    );
  }
  pdf.setTextColor(0, 0, 0);

  // --- Page 2 onward: asset table ---
  pdf.addPage();
  let y = PAGE_MARGIN;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(13);
  pdf.text(`Assets (${rows.length})`, PAGE_MARGIN, y + 12);
  y += 22;

  const drawHeader = () => {
    pdf.setFillColor(230, 230, 230);
    pdf.rect(PAGE_MARGIN, y, CONTENT_WIDTH, TABLE_LINE_HEIGHT + TABLE_CELL_PADDING * 2, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(TABLE_FONT_SIZE);
    let x = PAGE_MARGIN;
    for (const column of PDF_COLUMNS) {
      pdf.text(column.title, x + TABLE_CELL_PADDING, y + TABLE_CELL_PADDING + TABLE_FONT_SIZE);
      x += column.width;
    }
    y += TABLE_LINE_HEIGHT + TABLE_CELL_PADDING * 2;
    pdf.setFont("helvetica", "normal");
  };

  if (rows.length === 0) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.text("No assets have been placed.", PAGE_MARGIN, y + 10);
  } else {
    drawHeader();
    for (const row of rows) {
      const cellLines = PDF_COLUMNS.map((column, index) => {
        // The first column leaves room for the icon.
        const iconRoom = index === 0 ? TABLE_ICON_SIZE + TABLE_CELL_PADDING : 0;
        return pdf.splitTextToSize(
          column.text(row),
          column.width - TABLE_CELL_PADDING * 2 - iconRoom
        ) as string[];
      });
      const lineCount = Math.max(...cellLines.map((lines) => lines.length));
      const rowHeight = lineCount * TABLE_LINE_HEIGHT + TABLE_CELL_PADDING * 2;
      if (y + rowHeight > PAGE_HEIGHT - PAGE_MARGIN) {
        pdf.addPage();
        y = PAGE_MARGIN;
        drawHeader();
      }
      const iconDataUrl = renderEmojiToCanvas(row.icon, 32).toDataURL("image/png");
      pdf.addImage(
        iconDataUrl,
        "PNG",
        PAGE_MARGIN + TABLE_CELL_PADDING,
        y + TABLE_CELL_PADDING,
        TABLE_ICON_SIZE,
        TABLE_ICON_SIZE
      );
      let x = PAGE_MARGIN;
      const textTop = y + TABLE_CELL_PADDING + TABLE_FONT_SIZE;
      for (const [index, lines] of cellLines.entries()) {
        const iconRoom = index === 0 ? TABLE_ICON_SIZE + TABLE_CELL_PADDING : 0;
        pdf.text(lines, x + TABLE_CELL_PADDING + iconRoom, textTop, {
          lineHeightFactor: TABLE_LINE_HEIGHT / TABLE_FONT_SIZE,
        });
        x += PDF_COLUMNS[index].width;
      }
      y += rowHeight;
      pdf.setDrawColor(200, 200, 200);
      pdf.line(PAGE_MARGIN, y, PAGE_MARGIN + CONTENT_WIDTH, y);
    }
  }

  // --- Footer on every page: the local generation time, lower right ---
  const generatedAtText = dayjs(generatedAtMs).format("YYYY-MM-DD HH:mm:ss");
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(SUBTEXT_FONT_SIZE);
  pdf.setTextColor(SUBTEXT_GREY, SUBTEXT_GREY, SUBTEXT_GREY);
  for (let pageNumber = 1; pageNumber <= pdf.getNumberOfPages(); pageNumber++) {
    pdf.setPage(pageNumber);
    pdf.text(generatedAtText, PAGE_MARGIN + CONTENT_WIDTH, FOOTER_BASELINE, { align: "right" });
  }

  return pdf.output("blob");
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/**
 * Assets report: a static map of every placed asset and the lander over the selected preset, beside a table of
 * where and when each asset was placed. Exports the same content as a PDF.
 */
const AssetsReportPage: FunctionComponent = () => {
  const mission = useMissionDocSelector((m) => m, refEqual);
  const missionName = useMissionDocSelector((m) => m.name, refEqual) ?? "";
  const selectedPresetUuid = useAppSelector((s) => s.preset.selectedPresetUuid, refEqual);
  const presetName =
    useMissionDocSelector((m) => m.presets?.[selectedPresetUuid]?.name ?? null, refEqual) || "None";
  const coordinateContext = useCoordinateEntryContext();
  const groups = useMemo(
    () =>
      mission ? getAssetReportGroups(mission, coordinateContext) : { placed: [], notPlaced: [] },
    [mission, coordinateContext]
  );

  const [showNotPlaced, setShowNotPlaced] = useState(false);
  const [mapCapture, setMapCapture] = useState<ReportMapCapture | null>(null);
  const [mapUpdating, setMapUpdating] = useState(true);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);

  const tableRows = useMemo(
    () => (showNotPlaced ? [...groups.placed, ...groups.notPlaced] : groups.placed),
    [showNotPlaced, groups]
  );

  // Anything drawn on the report map changing means the current image is out of date until
  // the map captures again.
  const mapInputsKey = useMemo(
    () =>
      JSON.stringify([
        selectedPresetUuid,
        mission?.landerLocation,
        Object.values(mission?.assets ?? {})
          .filter((asset) => isPlacedLocation(asset.location))
          .map((asset) => [
            asset.uuid,
            asset.name,
            asset.icon,
            asset.color,
            asset.location,
            asset.uncertaintyMeters,
          ]),
      ]),
    [selectedPresetUuid, mission?.landerLocation, mission?.assets]
  );
  useEffect(() => {
    setMapUpdating(true);
  }, [mapInputsKey]);

  const handleCapture = useCallback((capture: ReportMapCapture) => {
    if (capture.status === "error") {
      clientLogger.warning({
        logId: "assets-report:handleCapture:reportMapImageCouldNotBeExported",
        logValue: capture.message,
      });
    }
    setMapCapture(capture);
    setMapUpdating(false);
  }, []);

  const hasPlacedAssets = groups.placed.length > 0;
  const waitingForMap = hasPlacedAssets && mapUpdating;

  const exportPdf = async () => {
    setExportError("");
    setExporting(true);
    try {
      const blob = await buildAssetReportPdf({
        missionName,
        presetName,
        placedCount: groups.placed.length,
        rows: tableRows,
        mapCapture: hasPlacedAssets ? mapCapture : null,
        generatedAtMs: Date.now(),
      });
      const element = document.createElement("a");
      element.href = URL.createObjectURL(blob);
      element.download = `${missionName}_assets_report.pdf`;
      document.body.appendChild(element); // Required for this to work in Firefox
      element.click();
    } catch (error) {
      clientLogger.error(
        {
          logId: "assets-report:exportPdf:pdfGenerationFailed",
          logValue: "Assets report PDF generation failed",
        },
        error instanceof Error ? error : new Error(String(error))
      );
      setExportError("PDF export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className={styles.page} data-testid="assets-report">
      <div className={styles.header}>
        <div>
          <div className={styles.title}>Assets Report</div>
          <div className={styles.summary} data-testid="assets-report-summary">
            Map preset: {presetName} · {groups.placed.length} placed
          </div>
        </div>
        <div className={styles.exportControls}>
          {exportError && <span className={styles.error}>{exportError}</span>}
          <Button
            label={exporting ? "Exporting…" : "Export PDF"}
            ariaLabel="Export assets report PDF"
            icon={faFilePdf}
            enabled={!waitingForMap && !exporting}
            toolTip={waitingForMap ? "Waiting for the map image" : undefined}
            onClick={() => exportPdf()}
          />
        </div>
      </div>

      <div className={styles.content}>
        <div className={styles.mapSection}>
          {!hasPlacedAssets ? (
            <div className={styles.mapMessage}>No assets have been placed, so there is no map.</div>
          ) : mapCapture?.status === "captured" ? (
            <div className={styles.mapImageContainer}>
              <img
                className={styles.mapImage}
                src={mapCapture.dataUrl}
                alt="Map of placed assets"
                data-testid="assets-report-map-image"
              />
              {mapUpdating && <div className={styles.mapUpdating}>Updating map…</div>}
              {!mapCapture.complete && (
                <div className={styles.mapNote}>
                  Some map layers had not finished loading when this image was created.
                </div>
              )}
            </div>
          ) : mapCapture?.status === "error" ? (
            <div className={`${styles.mapMessage} ${styles.error}`}>{mapCapture.message}</div>
          ) : (
            <div className={styles.mapMessage}>Creating map image…</div>
          )}
        </div>

        <div className={styles.tableSection}>
          <div className={styles.tableControls}>
            <Checkbox
              checked={showNotPlaced}
              onChange={(event) => setShowNotPlaced(event.target.checked)}
              label="Show assets not placed"
              uniqueId="assets-report-show-not-placed"
            />
          </div>
          {tableRows.length > 0 ? (
            <table className={styles.table} data-testid="assets-report-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Location</th>
                  <th>Elev.</th>
                  <th>Radius</th>
                  <th>PET (EVA / REX)</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row) => (
                  <tr key={row.uuid} data-testid="assets-report-row">
                    <td>
                      <div className={styles.assetName}>
                        <EmojiRenderer iconValue={row.icon} />
                        <span data-testid="assets-report-asset-name">{row.name}</span>
                      </div>
                      {row.hiddenReason && (
                        <div className={styles.secondaryText}>
                          {HIDDEN_REASON_LABELS[row.hiddenReason]}
                        </div>
                      )}
                    </td>
                    <td>
                      {getLocationLines(row).map((line, index) => (
                        <div key={index} className={index > 0 ? styles.secondaryText : undefined}>
                          {line}
                        </div>
                      ))}
                    </td>
                    <td>{row.elevation}</td>
                    <td>{row.uncertaintyMeters} m</td>
                    <td>
                      {getPetLines(row).map((line, index) => (
                        <div key={index} className={index > 0 ? styles.secondaryText : undefined}>
                          {line}
                        </div>
                      ))}
                    </td>
                    <td className={styles.notes}>{row.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className={styles.emptyText}>No assets have been placed.</div>
          )}
        </div>
      </div>

      {hasPlacedAssets && <AegisMapReport onCapture={handleCapture} refreshKey={mapInputsKey} />}
    </div>
  );
};

export default AssetsReportPage;
