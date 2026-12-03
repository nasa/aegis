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

function rowTexts(page: Page): string[] {
  return page
    .getByTestId("assets-report-row")
    .elements()
    .map((row) => row.textContent ?? "");
}

function rowNames(page: Page): string[] {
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

function showNotPlacedCheckbox(page: Page) {
  return page.getByText("Show assets not placed", { exact: true });
}

function exportButton(page: Page) {
  return page.getByLabelText("Export assets report PDF", { exact: true });
}

test("assets report lists placed assets, maps only them with labels and grid, and refreshes after asset and preset changes", async ({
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
    .toMatchTextContent(exactText(`Map preset: ${MISSION_NAMES.presetA} · 2 placed`));
  // Placed assets are name-sorted; the hidden one is listed and marked. Unplaced ones are not.
  await expect.poll(() => rowNames(page)).toEqual(["Beacon", "Core sampler"]);
  const [beaconRow, samplerRow] = rowTexts(page);
  expect(beaconRow).toContain("Beacon");
  expect(beaconRow).toContain("Hidden on map");
  expect(samplerRow).toContain("Core sampler");
  expect(samplerRow).toContain("0.001200, 0.001800");
  expect(samplerRow).toContain("12.3 m");
  expect(samplerRow).toContain("5 m");
  // PET and its EVA / REX share one cell; the last-edited time is not shown.
  const samplerCells = page.getByTestId("assets-report-row").elements()[1].querySelectorAll("td");
  expect(samplerCells).toHaveLength(6);
  expect(samplerCells[4].textContent).toBe(
    `+01:02:05${MISSION_NAMES.evaA} / ${MISSION_NAMES.rexA}`
  );
  expect(samplerRow).not.toContain("2026-10-24");
  expect(samplerRow).toContain("Left at the ridge");
  expect(page.getByText("Spare bag").query()).toBeNull();
  expect(
    page
      .getByText(/not placed/i)
      .elements()
      .map((element) => element.textContent)
  ).toEqual(["Show assets not placed"]);

  // Checking the box adds the unplaced assets to the table, after the placed ones.
  await showNotPlacedCheckbox(page).click();
  await expect.poll(() => rowNames(page)).toEqual(["Beacon", "Core sampler", "Spare bag"]);
  expect(rowTexts(page)[2]).toContain("Not placed");
  await showNotPlacedCheckbox(page).click();
  await expect.poll(() => rowNames(page)).toEqual(["Beacon", "Core sampler"]);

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
  // The lander always draws, at the mission's lander location.
  const lander = reportFeatures.find((feature) => feature.id === "lander");
  expect(lander?.geometryType).toBe("Point");
  expect(lander?.visible).toBe(true);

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
    .toMatchTextContent(exactText(`Map preset: ${MISSION_NAMES.presetB} · 3 placed`));
  await expect.poll(() => rowNames(page)).toEqual(["Beacon", "Core drill", "Spare bag"]);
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

test("assets report PDF has the map on page 1 and the table rows shown in the report", async ({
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
  expect(pdfText).not.toMatch(/\(\d+ placed\)/);
  // The local generation time is in the lower right of both pages, with no label or UTC suffix.
  expect(pdfText.match(/\(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\)/g)).toHaveLength(2);
  expect(pdfText).not.toContain("Generated");
  expect(pdfText).not.toContain("UTC");
  expect(pdfText).toContain("(Assets \\(1\\))");
  expect(pdfText).toContain("(PET \\(EVA / REX\\))");
  expect(pdfText).not.toContain("(Last Edited");
  expect(pdfText).toContain("(Core sampler)");
  expect(pdfText).toContain("(+01:02:05)");
  expect(pdfText).not.toContain("(Spare bag)");
  expect(pdfText).not.toMatch(/not placed/i);
  // The captured map is embedded as a JPEG image.
  expect(pdfText).toContain("/Filter /DCTDecode");

  // With unplaced assets shown, the PDF table includes them too.
  await showNotPlacedCheckbox(page).click();
  await expect.poll(() => rowNames(page)).toEqual(["Core sampler", "Spare bag"]);
  const withNotPlaced = await (
    await mission.captureDownload(() => exportButton(page).click())
  ).text();
  expect(withNotPlaced).toContain("(Assets \\(2\\))");
  expect(withNotPlaced).toContain("(Spare bag)");
  expect(withNotPlaced).toContain("(Not placed)");
});

test("assets report without placed assets has no map and shows unplaced assets only when asked", async ({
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
  expect(pdfText).not.toContain("(Spare bag)");
  expect(pdfText).not.toContain("/Filter /DCTDecode");

  await showNotPlacedCheckbox(page).click();
  await expect.poll(() => rowNames(page)).toEqual(["Spare bag"]);
});
