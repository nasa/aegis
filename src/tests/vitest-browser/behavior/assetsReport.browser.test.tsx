import type { BrowserPage as Page } from "vitest/browser";
import { test as base, expect } from "./missionHarness";
import { exactText } from "./browserAssertions";
import { readMapFeatures } from "./mapObserver";
import { seedAsset } from "tests/playwright/fixtures/entitySeeds";
import { MISSION_NAMES } from "tests/playwright/fixtures/missionSeed";

/** The execution scenario seeds the REX that supplies asset PETs. */
const test = base.extend({ scenario: "execution" as BehavioralScenario });

const sampler = "94000000-0000-4000-8000-000000000001";
const beacon = "94000000-0000-4000-8000-000000000002";
const spareBag = "94000000-0000-4000-8000-000000000003";

async function openAssetsReport(page: Page): Promise<void> {
  await page.getByLabelText("reports Section", { exact: true }).click();
  await page.getByTestId("reports-tab-assets").click();
  await expect.element(page.getByTestId("assets-report")).toBeVisible();
}

async function selectPreset(page: Page, name: string): Promise<void> {
  await page.getByLabelText("preset Section", { exact: true }).click();
  await page
    .getByLabelText("mapPreset", { exact: true })
    .filter({ hasText: name })
    .getByText(name, { exact: true })
    .click();
  await expect
    .element(page.getBySelector('div[aria-label="Preset Title"]'))
    .toMatchTextContent(exactText(name));
}

function placedRowTexts(page: Page): string[] {
  return page
    .getByTestId("assets-report-placed-row")
    .elements()
    .map((row) => row.textContent ?? "");
}

function placedRowNames(page: Page): string[] {
  return page
    .getByTestId("assets-report-asset-name")
    .elements()
    .map((name) => name.textContent ?? "");
}

function mapImageSource(page: Page): string {
  return page.getByTestId("assets-report-map-image").query()?.getAttribute("src") ?? "";
}

/** Reports are only available on missions using the v2 action system. */
function useReportsActionSystem(doc: Mission): void {
  doc.actionSystemVersion = 2;
  doc.actionDefinitions = { verbs: {}, nouns: {}, adjectives: {} };
}

function exportButton(page: Page) {
  return page.getByLabelText("Export assets report PDF", { exact: true });
}

test("assets report groups assets, maps only placed assets with labels and grid, and refreshes after asset and preset changes", async ({
  page,
  mission,
}) => {
  await mission.change((doc) => {
    useReportsActionSystem(doc);
    // The report draws the grid even when every preset hides it.
    for (const presetUuid of [mission.ids.presetA, mission.ids.presetB]) {
      doc.presets[presetUuid].mapGridControl.visible = false;
      doc.presets[presetUuid].mapGridControl.labelsVisible = false;
    }
    doc.assets[sampler] = seedAsset({
      uuid: sampler,
      name: "Core sampler",
      icon: "1f4e6",
      location: { lat: 0.0012, lng: 0.0018 },
      elevation: 12.34,
      uncertaintyMeters: 5,
      petSeconds: 3725,
      rexUuid: mission.ids.rexA,
      notes: "Left at the ridge",
    });
    doc.assets[beacon] = seedAsset({
      uuid: beacon,
      name: "Beacon",
      visible: false,
      location: { lat: 0.0008, lng: 0.0022 },
    });
    doc.assets[spareBag] = seedAsset({ uuid: spareBag, name: "Spare bag" });
  });
  await mission.open();
  await openAssetsReport(page);

  await expect
    .element(page.getByTestId("assets-report-summary"))
    .toMatchTextContent(
      exactText(`Map preset: ${MISSION_NAMES.presetA} · 2 placed · 1 not placed`)
    );
  // Placed assets are name-sorted; the hidden one is listed and marked.
  await expect.poll(() => placedRowNames(page)).toEqual(["Beacon", "Core sampler"]);
  const [beaconRow, samplerRow] = placedRowTexts(page);
  expect(beaconRow).toContain("Beacon");
  expect(beaconRow).toContain("Hidden on map");
  expect(samplerRow).toContain("Core sampler");
  expect(samplerRow).toContain("0.001200, 0.001800");
  expect(samplerRow).toContain("12.3 m");
  expect(samplerRow).toContain("5 m");
  expect(samplerRow).toContain(`${MISSION_NAMES.evaA} / ${MISSION_NAMES.rexA}`);
  expect(samplerRow).toContain("+01:02:05");
  expect(samplerRow).toContain("2026-10-24 12:00:00");
  expect(samplerRow).toContain("Left at the ridge");
  await expect
    .element(page.getByTestId("assets-report-not-placed"))
    .toMatchTextContent(exactText("Not Placed (1)Spare bag"));

  // The static image is a JPEG capture of a map that holds only assets, their labels and the grid.
  await expect.element(page.getByTestId("assets-report-map-image")).toBeVisible();
  expect(mapImageSource(page)).toMatch(/^data:image\/jpeg;base64,/);
  await expect.element(exportButton(page)).toHaveAttribute("aria-disabled", "false");
  const reportFeatures = readMapFeatures("report");
  expect(
    reportFeatures
      .filter((feature) => feature.labelType === null && feature.geometryType === "Point")
      .map((feature) => feature.id)
      .filter((id) => id === sampler || id === beacon)
      .sort()
  ).toEqual([sampler, beacon].sort());
  expect(
    reportFeatures
      .filter((feature) => feature.labelType === "asset")
      .map((feature) => feature.name)
      .sort()
  ).toEqual(["Beacon", "Core sampler"]);
  expect(
    reportFeatures.filter((feature) => feature.labelType !== null && feature.labelType !== "asset")
  ).toEqual([]);
  for (const name of [MISSION_NAMES.stationA, MISSION_NAMES.stationB, MISSION_NAMES.poiA]) {
    expect(reportFeatures.some((feature) => feature.name === name)).toBe(false);
  }
  expect(reportFeatures.some((feature) => feature.geometryType === "LineString")).toBe(true);
  expect(reportFeatures.some((feature) => feature.id === spareBag)).toBe(false);

  // A change while the report is open produces a new capture.
  const firstImage = mapImageSource(page);
  await mission.change((doc) => {
    doc.assets[beacon].location = { lat: 0.0004, lng: 0.0026 };
  });
  await expect.poll(() => mapImageSource(page)).not.toBe(firstImage);
  await expect.element(exportButton(page)).toHaveAttribute("aria-disabled", "false");

  // Leaving the report, then changing the preset and an asset, shows the new values on return.
  await selectPreset(page, MISSION_NAMES.presetB);
  await expect.element(page.getByTestId("assets-report")).not.toBeInTheDocument();
  await mission.change((doc) => {
    doc.assets[sampler].name = "Core drill";
    doc.assets[spareBag].location = { lat: 0.0015, lng: 0.0012 };
  });
  await openAssetsReport(page);
  await expect
    .element(page.getByTestId("assets-report-summary"))
    .toMatchTextContent(
      exactText(`Map preset: ${MISSION_NAMES.presetB} · 3 placed · 0 not placed`)
    );
  await expect.poll(() => placedRowNames(page)).toEqual(["Beacon", "Core drill", "Spare bag"]);
  await expect.element(page.getByTestId("assets-report-not-placed")).not.toBeInTheDocument();
  await expect.element(page.getByTestId("assets-report-map-image")).toBeVisible();
  await expect
    .poll(() =>
      readMapFeatures("report")
        .filter((feature) => feature.labelType === "asset")
        .map((feature) => feature.name)
        .sort()
    )
    .toEqual(["Beacon", "Core drill", "Spare bag"]);
});

test("assets report exports a PDF with the map, placed assets and not placed assets", async ({
  page,
  mission,
}) => {
  await mission.change((doc) => {
    useReportsActionSystem(doc);
    doc.assets[sampler] = seedAsset({
      uuid: sampler,
      name: "Core sampler",
      location: { lat: 0.0012, lng: 0.0018 },
      petSeconds: 3725,
      rexUuid: mission.ids.rexA,
    });
    doc.assets[spareBag] = seedAsset({ uuid: spareBag, name: "Spare bag" });
  });
  await mission.open();
  await openAssetsReport(page);
  await expect.element(page.getByTestId("assets-report-map-image")).toBeVisible();
  await expect.element(exportButton(page)).toHaveAttribute("aria-disabled", "false");

  const download = await mission.captureDownload(() => exportButton(page).click());
  const missionName = (await mission.read()).name;
  expect(download.filename).toBe(`${missionName}_assets_report.pdf`);
  expect(download.blob.type).toBe("application/pdf");
  const pdfText = await download.text();
  expect(pdfText.startsWith("%PDF-")).toBe(true);
  expect(pdfText).toContain("(Assets Report)");
  expect(pdfText).toContain(`(Map preset: ${MISSION_NAMES.presetA})`);
  expect(pdfText).toContain("(Placed Assets \\(1\\))");
  expect(pdfText).toContain("(Core sampler)");
  expect(pdfText).toContain("(+01:02:05)");
  expect(pdfText).toContain("(Not Placed \\(1\\))");
  expect(pdfText).toContain("(Spare bag)");
  // The captured map is embedded as a JPEG image.
  expect(pdfText).toContain("/Filter /DCTDecode");
});

test("assets report without placed assets has no map and still exports the not placed list", async ({
  page,
  mission,
}) => {
  await mission.change((doc) => {
    useReportsActionSystem(doc);
    doc.assets[spareBag] = seedAsset({ uuid: spareBag, name: "Spare bag" });
  });
  await mission.open();
  await openAssetsReport(page);
  await expect
    .element(page.getByText("No assets have been placed, so there is no map.", { exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByText("No assets have been placed.", { exact: true }))
    .toBeVisible();
  expect(readMapFeatures("report")).toEqual([]);
  await expect.element(exportButton(page)).toHaveAttribute("aria-disabled", "false");

  const download = await mission.captureDownload(() => exportButton(page).click());
  const pdfText = await download.text();
  expect(pdfText).toContain("(No assets have been placed, so there is no map.)");
  expect(pdfText).toContain("(Spare bag)");
  expect(pdfText).not.toContain("/Filter /DCTDecode");
});
