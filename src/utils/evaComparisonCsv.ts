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

// CSV readers can drop duplicate headers. Leave existing numbered labels untouched.
function uniqueNames(names: string[]): string[] {
  const reserved = new Set(names);
  const counts = new Map<string, number>();
  return names.map((name) => {
    let count = (counts.get(name) ?? 0) + 1;
    while (count > 1 && reserved.has(`${name} (${count})`)) count++;
    counts.set(name, count);
    return count === 1 ? name : `${name} (${count})`;
  });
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
  const names = columns.map((column) => {
    const name = columnName(column);
    return column.key === baselineKey ? `${name} (baseline)` : name;
  });
  uniqueNames(names).forEach((name, index) => {
    headers.push(quote(name));
    if (diffMode && columns[index].key !== baselineKey)
      headers.push(quote(`Δ vs baseline: ${name}`));
  });

  const lines = [headers.join(",")];
  for (const row of EVA_COMPARISON_METRIC_ROWS) {
    if (visibleRowIds && !visibleRowIds.includes(row.id)) continue;
    const cells = [quote(row.label), row.unit ?? ""];
    const base = baseline?.[row.id];
    for (const column of columns) {
      const value = metricsByColumnKey[column.key]?.[row.id];
      cells.push(Number.isFinite(value) ? String(value) : "");
      if (diffMode && column.key !== baselineKey) {
        cells.push(
          Number.isFinite(value) && Number.isFinite(base)
            ? String(comparisonDelta(value, base))
            : ""
        );
      }
    }
    lines.push(cells.join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
