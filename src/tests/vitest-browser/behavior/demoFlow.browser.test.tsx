import { test as base, expect } from "./missionHarness";
import { defaultSublayerStyle } from "store/storeUtils/sublayer";
import { MISSION_NAMES } from "tests/playwright/fixtures/missionSeed";

const layerUuid = "30000000-0000-4000-8000-00000000d001";
const sublayerUuid = "30000000-0000-4000-8000-00000000d002";

const homepageTest = base.extend({
  requestHandlers: {
    "/api/v1/missionHomepageItems": () =>
      Response.json({
        status: "success",
        data: [
          {
            id: 1,
            name: "Browser behavior mission",
            runningRex: null,
          },
        ],
      }),
  },
});

homepageTest("homepage links to Dashboard and Admin", async ({ page, mission }) => {
  await mission.open({ path: "/", waitForReady: false });
  await expect.element(page.getByText("Select a Mission", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Dashboard" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Admin" })).toBeVisible();
});

base("editor left rail shows section labels", async ({ page, mission }) => {
  await mission.open();
  const leftRail = page.getByTestId("mission-panel-left");
  await expect.element(leftRail.getByText("Mission", { exact: true })).toBeVisible();
  await expect.element(leftRail.getByText("Maps", { exact: true })).toBeVisible();
  await expect.element(leftRail.getByText("POIs", { exact: true })).toBeVisible();
  await expect.element(leftRail.getByText("Stations", { exact: true })).toBeVisible();
  await expect.element(leftRail.getByText("EVAs", { exact: true })).toBeVisible();
});

base("Positions widget stays closed when no REX is selected", async ({ page, mission }) => {
  await mission.open();
  await expect.element(page.getByTestId("rex-menu-launcher")).toBeVisible();
  expect(page.getByTestId("positions-menu").length).toBe(0);
});

const layerTest = base.extend({
  requestHandlers: {
    "/static/missionFiles/1/Data/demo-overlay.geojson": () =>
      Response.json({ type: "FeatureCollection", features: [] }),
  },
});

layerTest("preset layer visibility can be toggled with Edit off", async ({ page, mission }) => {
  await mission.change((doc) => {
    doc.layers[layerUuid] = {
      uuid: layerUuid,
      name: "Demo layer",
      createdAt: 1,
      updatedAt: 1,
    };
    doc.sublayers[sublayerUuid] = {
      uuid: sublayerUuid,
      layerUuid,
      type: "vector",
      name: "Demo overlay",
      description: "Layer toggled without Edit",
      legend: null,
      path: "demo-overlay.geojson",
      tilePattern: null,
      boundingBox: null,
      tileFormat: null,
      minNativeZoom: null,
      maxNativeZoom: null,
      maxZoom: null,
      isTimeBased: false,
      timeLayerManifest: [],
      createdAt: 1,
      updatedAt: 1,
    };
    for (const presetUuid of [mission.ids.presetA, mission.ids.presetB]) {
      const preset = doc.presets[presetUuid];
      preset.layerOrder = [{ layerUuid, sublayerUuids: [sublayerUuid] }];
      preset.mapSublayerControls[sublayerUuid] = {
        name: "Demo overlay",
        sublayerUuid,
        visible: true,
        style: { ...defaultSublayerStyle },
      };
    }
  });

  await mission.open();
  await expect
    .element(page.getByLabelText("globalEditToggle", { exact: true }))
    .toHaveAttribute("data-tooltip-content", "Turn On Edit Mode");
  await page.getByLabelText("preset Section", { exact: true }).click();
  await page
    .getByLabelText("mapPreset", { exact: true })
    .filter({ hasText: MISSION_NAMES.presetA })
    .getByText(MISSION_NAMES.presetA, { exact: true })
    .click();
  await page.getByLabelText("layers_panel", { exact: true }).click();
  await expect.element(page.getByText("Demo overlay (vector)", { exact: true })).toBeVisible();
  await page
    .getByText("Demo overlay (vector)", { exact: true })
    .getBySelector("..")
    .getBySelector('svg[data-icon="eye"]')
    .click();
  await expect
    .poll(
      async () =>
        (await mission.read()).presets[mission.ids.presetA].mapSublayerControls[sublayerUuid]
          .visible
    )
    .toBe(false);
});
