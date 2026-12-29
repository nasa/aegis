import { userEvent } from "vitest/browser";
import { test as base, expect } from "./missionHarness";

const test = base.extend({ scenario: "execution" as BehavioralScenario });
const point = (meters: number): AEGISPoint => ({
  lat: 0,
  lng: ((meters / 6378137) * 180) / Math.PI,
});

test("route scenarios compare plans, follow mission rates and leave the document unchanged", async ({
  mission,
  page,
}) => {
  const ids = mission.ids;
  await mission.change((doc) => {
    doc.actionSystemVersion = 2;
    doc.actionDefinitions = { verbs: {}, nouns: {}, adjectives: {} };
    doc.planet = "earth";
    doc.traverseRate = 3;
    doc.walkbackRate = 3;
    doc.evas[ids.evaA].traverseRate = null;
    doc.evas[ids.evaA].duration = 30;
    for (const [id, meters] of [
      [ids.stationA, 100],
      [ids.stationB, 300],
    ] as const) {
      const station = doc.stations[id];
      station.location = point(meters);
      station.walkbackPath = [point(meters), point(0)];
      station.walkbackPathSegmentDistances = [meters];
    }
    for (const [id, start, end] of [
      [ids.traverseOutbound, 0, 100],
      [ids.traverseA, 100, 300],
      [ids.traverseReturn, 300, 0],
      [ids.traverseB, 0, 300],
      [ids.traverseBReturn, 300, 0],
    ] as const) {
      doc.traverses[id].path = [point(start), point(end)];
      doc.traverses[id].pathSegmentDistances = [Math.abs(end - start)];
    }
  });
  const before = await mission.read();
  await mission.open();
  await page.getByLabelText("reports Section", { exact: true }).click();
  await page.getByText("Route Assessment", { exact: true }).click();
  const alpha = page.getByRole("article", { name: "Survey Alpha", exact: true });
  await expect.element(alpha).toBeVisible();
  await expect.element(page.getByRole("article", { name: "Survey Bravo" })).toBeVisible();
  expect(page.getByRole("article").length).toBe(2);

  const metric = (label: string) =>
    alpha.getByText(label, { exact: true }).element().nextElementSibling?.textContent.trim();
  // 600 m at 3 km/h plus the six-minute sample action.
  await expect.poll(() => metric("Route time")).toBe("18 min");
  expect(metric("Margin after reserve")).toBe("12 min");
  expect(metric("Break-even speed")).toBe("50%");
  await expect.element(alpha.getByText(/Original schedule.*65 min/)).toBeVisible();
  await alpha.getByText("Route details", { exact: true }).click();
  const returnFromBravo = () =>
    alpha
      .getByRole("row", { name: /^Bravo station/ })
      .getBySelector("th, td")
      .elements()
      .map((cell) => cell.textContent.trim())
      .slice(1);
  await expect.poll(returnFromBravo).toEqual(["6 min", "18 min", "12 min"]);

  page.getByRole("slider", { name: "Travel speed" }).element().focus();
  await userEvent.keyboard("{Home}");
  await expect.poll(() => metric("Route time")).toBe("30 min");
  page.getByRole("slider", { name: "Reserve minutes" }).element().focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => metric("Margin after reserve")).toBe("-1 min");
  expect(returnFromBravo()).toEqual(["12 min", "30 min", "-1 min"]);

  await page.getByRole("button", { name: "Reset scenario" }).click();
  await expect.poll(() => metric("Margin after reserve")).toBe("12 min");
  expect(await mission.read()).toEqual(before);

  await mission.change((doc) => {
    doc.traverseRate = 6;
  });
  await expect.poll(() => metric("Route time")).toBe("12 min");
  expect(returnFromBravo()).toEqual(["6 min", "15 min", "15 min"]);
  await mission.change((doc) => {
    doc.walkbackRate = 6;
  });
  await expect.poll(returnFromBravo).toEqual(["3 min", "12 min", "18 min"]);
  expect(metric("Route time")).toBe("12 min");
});

test("executions alone do not supply planned routes", async ({ mission, page }) => {
  await mission.change((doc) => {
    doc.actionSystemVersion = 2;
    doc.actionDefinitions = { verbs: {}, nouns: {}, adjectives: {} };
    delete doc.evas[mission.ids.evaA];
    delete doc.evas[mission.ids.evaB];
  });
  await mission.open();
  await page.getByLabelText("reports Section", { exact: true }).click();
  await page.getByText("Route Assessment", { exact: true }).click();
  await expect.element(page.getByText("No planned EVAs.", { exact: true })).toBeVisible();
});
