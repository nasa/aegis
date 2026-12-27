import { test, expect } from "./missionHarness";

test("the editor first screen shows a mission summary with plan counts", async ({
  page,
  mission,
}) => {
  await mission.open();
  const summary = page.getByLabelText("missionSummary", { exact: true });
  await expect.element(summary).toBeVisible();
  await expect.element(summary.getByText("Mission summary", { exact: true })).toBeVisible();
  await expect
    .element(summary.getByText("Browser behavior mission", { exact: true }))
    .toBeVisible();
  await expect.element(summary.getByText("EVAs", { exact: true })).toBeVisible();
  await expect.element(summary.getByText("Stations", { exact: true })).toBeVisible();
  await expect.element(summary.getByText("POIs", { exact: true })).toBeVisible();
});
