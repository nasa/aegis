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

  it("keeps both default-named campaigns and their deltas distinct", () => {
    const campaign: EvaReportColumn = {
      ...plan,
      key: "a",
      kind: "campaignPlanned",
      campaignUuid: "a",
      groupKey: "campaign:a",
      groupLabel: "(Campaign Name)",
      label: "Planned set",
    };
    const csv = evaComparisonCsv({
      columns: [
        plan,
        campaign,
        { ...campaign, key: "b", campaignUuid: "b", groupKey: "campaign:b" },
      ],
      baselineKey: "plan",
      visibleRowIds: ["stationCount"],
      diffMode: true,
      metricsByColumnKey: {
        plan: { stationCount: 2 },
        a: { stationCount: 3 },
        b: { stationCount: 7 },
      },
    });
    const name = "Campaign: (Campaign Name): Planned set";
    expect(csv.split("\r\n")).toEqual([
      `Metric,Unit,"EVA: Alpha (baseline)","${name}","Δ vs baseline: ${name}","${name} (2)","Δ vs baseline: ${name} (2)"`,
      '"Station count",,2,3,1,7,5',
      "",
    ]);
  });

  it("reserves existing numbered names before disambiguating duplicates", () => {
    const csv = evaComparisonCsv({
      columns: [plan, { ...plan, key: "copy" }, { ...plan, key: "numbered", label: "Alpha (2)" }],
      baselineKey: null,
      visibleRowIds: [],
      diffMode: false,
      metricsByColumnKey: {},
    });
    expect(csv).toBe('Metric,Unit,"EVA: Alpha","EVA: Alpha (3)","EVA: Alpha (2)"\r\n');
  });

  it("uses the comparison's floating point tolerance and leaves unavailable deltas blank", () => {
    const csv = evaComparisonCsv({
      columns: [plan, run],
      baselineKey: "plan",
      visibleRowIds: ["totalTraverseTime", "totalAscent", "totalTraverseDistance"],
      diffMode: true,
      metricsByColumnKey: {
        plan: { totalTraverseTime: 0.1 + 0.2, totalAscent: 10, totalTraverseDistance: NaN },
        run: { totalTraverseTime: 0.3, totalAscent: null, totalTraverseDistance: 300 },
      },
    });
    expect(csv).toContain('"Traverse time",min,0.30000000000000004,0.3,0\r\n');
    expect(csv).toContain('"Total traverse distance",m,,300,\r\n');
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
