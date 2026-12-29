import { comparisonDelta, EVA_COMPARISON_METRIC_ROWS } from "utils/evaComparison";
import { formatReportColumnLabel, getReportRexEvaName } from "utils/evaReportColumns";

const quote = (text: string) => '"' + text.replaceAll('"', '""') + '"';

// Put a fixed text prefix before mission-supplied names, even if they start with "=".
function columnName(column: EvaReportColumn): string {
  const label = formatReportColumnLabel(column);
  const parent = getReportRexEvaName(column);
  if (column.isRex) return parent ? `${label} (${parent})` : label;
  return `${column.campaignUuid ? "Campaign" : "EVA"}: ${label}`;
}

/** Export summary values only. In Diff mode, keep the raw totals alongside the deltas. */
export function evaComparisonCsv({
  columns,
  metricsByColumnKey,
  baselineKey,
  visibleRowIds,
  diffMode,
}: {
  columns: EvaReportColumn[];
  metricsByColumnKey: Record<string, EvaComparisonColumnValues>;
  baselineKey: string | null;
  visibleRowIds: string[] | null;
  diffMode: boolean;
}): string {
  const baseline = baselineKey ? metricsByColumnKey[baselineKey] : undefined;
  const headers = ["Metric", "Unit"];
  for (const column of columns) {
    const name = columnName(column);
    const isBaseline = column.key === baselineKey;
    headers.push(quote(isBaseline ? `${name} (baseline)` : name));
    if (diffMode && !isBaseline) headers.push(quote(`Δ vs baseline: ${name}`));
  }

  const lines = [headers.join(",")];
  for (const row of EVA_COMPARISON_METRIC_ROWS) {
    if (visibleRowIds && !visibleRowIds.includes(row.id)) continue;
    const cells = [quote(row.label), row.unit ?? ""];
    const base = baseline?.[row.id];
    for (const column of columns) {
      const value = metricsByColumnKey[column.key]?.[row.id];
      cells.push(value == null ? "" : String(value));
      if (diffMode && column.key !== baselineKey) {
        cells.push(value == null || base == null ? "" : String(comparisonDelta(value, base)));
      }
    }
    lines.push(cells.join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
