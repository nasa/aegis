import { evaComparisonCsv } from "utils/evaComparisonCsv";

const plan: EvaReportColumn = {
  key: "plan",
  kind: "eva",
  isRex: false,
  label: "Alpha",
  groupKey: "plan",
  groupLabel: "Alpha",
};
const run: EvaReportColumn = { ...plan, key: "run", kind: "rex", isRex: true, label: "Run 1" };

describe("EVA comparison CSV", () => {
  it("preserves grid order, zeroes and missing values and omits hidden and member columns", () => {
    const csv = evaComparisonCsv({
      columns: [run, plan],
      baselineKey: "plan",
      visibleRowIds: ["actionsCompleteCount", "evaTimeMargin"],
      diffMode: true,
      metricsByColumnKey: {
        plan: { evaTimeMargin: 1.25, actionsCompleteCount: null },
        run: { evaTimeMargin: -0.5, actionsCompleteCount: 0 },
        run_station: { evaTimeMargin: 9 },
        hidden: { evaTimeMargin: 10 },
      },
    });
    expect(csv.split("\r\n")).toEqual([
      'Metric,Unit,"REX: Run 1 (Alpha)","Δ vs baseline: REX: Run 1 (Alpha)","EVA: Alpha (baseline)"',
      '"EVA time margin (allotted − calculated)",min,-0.5,-1.75,1.25',
      '"Actions complete",,0,,',
      "",
    ]);
  });

  it("uses the comparison's floating point tolerance and leaves unavailable deltas blank", () => {
    const csv = evaComparisonCsv({
      columns: [plan, run],
      baselineKey: "plan",
      visibleRowIds: ["totalTraverseTime", "totalAscent"],
      diffMode: true,
      metricsByColumnKey: {
        plan: { totalTraverseTime: 0.1 + 0.2, totalAscent: 10 },
        run: { totalTraverseTime: 0.3, totalAscent: null },
      },
    });
    expect(csv).toContain('"Traverse time",min,0.30000000000000004,0.3,0\r\n');
    expect(csv).toContain('"Total ascent",m,10,,\r\n');
  });

  it("quotes user labels, prefixes spreadsheet formulas and distinguishes campaign totals", () => {
    const csv = evaComparisonCsv({
      columns: [
        { ...plan, label: '=SUM(1,2) "North"\nRim' },
        {
          ...plan,
          key: "c",
          kind: "campaignPlanned",
          campaignUuid: "c",
          groupLabel: "South",
          label: "Planned",
        },
      ],
      baselineKey: "plan",
      visibleRowIds: null,
      diffMode: false,
      metricsByColumnKey: {},
    });
    expect(csv.split("\r\n")[0]).toBe(
      'Metric,Unit,"EVA: =SUM(1,2) ""North""\nRim (baseline)","Campaign: South: Planned"'
    );
    expect(csv).toContain('"Total EVA time (calculated)",min,,\r\n');
    expect(csv).toContain('"Actual distance walked",m,,\r\n');
  });
});
