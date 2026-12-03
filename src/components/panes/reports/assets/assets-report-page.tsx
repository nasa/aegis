import type { FunctionComponent } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { faFilePdf } from "@fortawesome/free-solid-svg-icons";

import styles from "./assets-report.module.css";
import { Button } from "components/interface/form/globalFields";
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
import { hhmmssFromSeconds, longDateFromDateNumeric } from "utils/formatting";
import { clientLogger } from "utils/logging/clientLogger";

const EM_DASH = "—";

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
      lastEditedUtc: longDateFromDateNumeric(asset.updatedAt || asset.createdAt),
    };
    (location ? placed : notPlaced).push(row);
  }

  placed.sort(compareByName);
  notPlaced.sort(compareByName);
  return { placed, notPlaced };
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

/** Placed-asset table columns; widths sum to `CONTENT_WIDTH`. */
const PDF_COLUMNS: { title: string; width: number; text: (row: AssetReportRow) => string }[] = [
  {
    title: "Asset",
    width: 120,
    text: (row) =>
      row.hiddenReason ? `${row.name}\n(${HIDDEN_REASON_LABELS[row.hiddenReason]})` : row.name,
  },
  {
    title: "Location",
    width: 140,
    text: (row) =>
      row.gridLocation === row.latLng ? row.latLng : `${row.gridLocation}\n${row.latLng}`,
  },
  { title: "Elev.", width: 45, text: (row) => row.elevation },
  { title: "Radius", width: 40, text: (row) => `${row.uncertaintyMeters} m` },
  { title: "EVA / REX", width: 110, text: (row) => `${row.evaName} / ${row.rexName}` },
  { title: "PET", width: 50, text: (row) => row.pet },
  { title: "Last Edited (UTC)", width: 85, text: (row) => row.lastEditedUtc },
  { title: "Notes", width: 130, text: (row) => row.notes },
];

/** Builds the Assets report PDF: a summary and map page, then the placed and not placed lists. */
async function buildAssetReportPdf({
  missionName,
  presetName,
  groups,
  mapCapture,
  generatedAtMs,
}: {
  missionName: string;
  presetName: string;
  groups: AssetReportGroups;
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
  const summaryLines = [
    `Mission: ${missionName}`,
    `Map preset: ${presetName}`,
    `Generated: ${longDateFromDateNumeric(generatedAtMs)} UTC`,
    `${groups.placed.length} placed, ${groups.notPlaced.length} not placed`,
  ];
  summaryLines.forEach((line, index) => pdf.text(line, PAGE_MARGIN, PAGE_MARGIN + 32 + index * 13));

  const mapTop = PAGE_MARGIN + 32 + summaryLines.length * 13;
  const mapMaxHeight = PAGE_HEIGHT - PAGE_MARGIN - mapTop - 12;
  if (mapCapture?.status === "captured") {
    const scale = Math.min(CONTENT_WIDTH / mapCapture.width, mapMaxHeight / mapCapture.height);
    const imageWidth = mapCapture.width * scale;
    const imageHeight = mapCapture.height * scale;
    pdf.addImage(mapCapture.dataUrl, "JPEG", PAGE_MARGIN, mapTop, imageWidth, imageHeight);
    if (!mapCapture.complete) {
      pdf.setFontSize(8);
      pdf.text(
        "Some map layers had not finished loading when this image was created.",
        PAGE_MARGIN,
        mapTop + imageHeight + 10
      );
    }
  } else {
    pdf.setFontSize(10);
    const message =
      mapCapture?.status === "error"
        ? mapCapture.message
        : groups.placed.length === 0
          ? "No assets have been placed, so there is no map."
          : "The map image is not available.";
    pdf.text(message, PAGE_MARGIN, mapTop + 14);
  }

  // --- Placed assets table ---
  pdf.addPage();
  let y = PAGE_MARGIN;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(13);
  pdf.text(`Placed Assets (${groups.placed.length})`, PAGE_MARGIN, y + 12);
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

  if (groups.placed.length === 0) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.text("No assets have been placed.", PAGE_MARGIN, y + 10);
    y += 20;
  } else {
    drawHeader();
    for (const row of groups.placed) {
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
    y += 16;
  }

  // --- Not placed assets: names only, in a smaller grey font ---
  if (groups.notPlaced.length > 0) {
    const names = pdf.splitTextToSize(
      groups.notPlaced.map((row) => row.name).join(", "),
      CONTENT_WIDTH
    ) as string[];
    if (y + 20 + names.length * TABLE_LINE_HEIGHT > PAGE_HEIGHT - PAGE_MARGIN) {
      pdf.addPage();
      y = PAGE_MARGIN;
    }
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10);
    pdf.setTextColor(110, 110, 110);
    pdf.text(`Not Placed (${groups.notPlaced.length})`, PAGE_MARGIN, y + 10);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(TABLE_FONT_SIZE);
    pdf.text(names, PAGE_MARGIN, y + 24, { lineHeightFactor: TABLE_LINE_HEIGHT / TABLE_FONT_SIZE });
    pdf.setTextColor(0, 0, 0);
  }

  return pdf.output("blob");
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/**
 * Assets report: a static map of every placed asset over the selected preset, the placed
 * assets with where and when they were placed, and a short list of assets not yet placed.
 * Exports the same content as a PDF.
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

  const [mapCapture, setMapCapture] = useState<ReportMapCapture | null>(null);
  const [mapUpdating, setMapUpdating] = useState(true);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);

  // Anything drawn on the report map changing means the current image is out of date until
  // the map captures again.
  const mapInputsKey = useMemo(
    () =>
      JSON.stringify([
        selectedPresetUuid,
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
    [selectedPresetUuid, mission?.assets]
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
        groups,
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
            Map preset: {presetName} · {groups.placed.length} placed · {groups.notPlaced.length} not
            placed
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

      <div className={styles.sectionTitle}>Placed ({groups.placed.length})</div>
      {hasPlacedAssets ? (
        <table className={styles.table} data-testid="assets-report-placed">
          <thead>
            <tr>
              <th>Asset</th>
              <th>Location</th>
              <th>Elev.</th>
              <th>Radius</th>
              <th>EVA / REX</th>
              <th>PET</th>
              <th>Last Edited (UTC)</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {groups.placed.map((row) => (
              <tr key={row.uuid} data-testid="assets-report-placed-row">
                <td>
                  <div className={styles.assetName}>
                    <EmojiRenderer iconValue={row.icon} />
                    <span data-testid="assets-report-asset-name">{row.name}</span>
                  </div>
                  {row.hiddenReason && (
                    <div className={styles.hiddenNote}>
                      {HIDDEN_REASON_LABELS[row.hiddenReason]}
                    </div>
                  )}
                </td>
                <td>
                  <div>{row.gridLocation}</div>
                  {row.gridLocation !== row.latLng && (
                    <div className={styles.secondaryText}>{row.latLng}</div>
                  )}
                </td>
                <td>{row.elevation}</td>
                <td>{row.uncertaintyMeters} m</td>
                <td>
                  {row.evaName} / {row.rexName}
                </td>
                <td>{row.pet}</td>
                <td>{row.lastEditedUtc}</td>
                <td className={styles.notes}>{row.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className={styles.emptyText}>No assets have been placed.</div>
      )}

      {groups.notPlaced.length > 0 && (
        <div className={styles.notPlaced} data-testid="assets-report-not-placed">
          <div className={styles.notPlacedTitle}>Not Placed ({groups.notPlaced.length})</div>
          <div className={styles.notPlacedNames}>
            {groups.notPlaced.map((row) => row.name).join(", ")}
          </div>
        </div>
      )}

      {hasPlacedAssets && <AegisMapReport onCapture={handleCapture} refreshKey={mapInputsKey} />}
    </div>
  );
};

export default AssetsReportPage;
