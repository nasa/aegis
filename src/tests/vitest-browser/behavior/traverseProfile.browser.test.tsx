import store from "store";
import { commands } from "vitest/browser";
import type { BrowserPage as Page } from "vitest/browser";
import { exactText } from "./browserAssertions";
import { test, expect } from "./missionHarness";
import { selectPlanningEva } from "./planningHelpers";

const timelineCanvas = (page: Page) => page.getBySelector('[class*="canvasContainer"] canvas');
const profileCanvas = (page: Page) =>
  page.getBySelector('[class*="measureCanvasContainer"] canvas');

async function doubleClickTimelineAt(
  page: Page,
  evaDurationMinutes: number,
  elapsedSeconds: number
): Promise<void> {
  await expect.element(timelineCanvas(page)).toBeVisible();
  const bounds = timelineCanvas(page).element().getBoundingClientRect();
  const timelineWidth = bounds.width - 150;
  const x = bounds.x + 75 + (elapsedSeconds * timelineWidth) / (evaDurationMinutes * 60);
  await commands.mapPointer("dblclick", x, bounds.y + 12);
}

const hoverValue = (page: Page, title: string) =>
  page
    .getBySelector('[class*="timelineHoverValueItem"]')
    .filter({ has: page.getByText(title, { exact: true }) })
    .getBySelector('[class*="timelineHoverValue"]')
    .last();

function formatSeconds(seconds: number): string {
  const rounded = Math.round(seconds);
  const minutes = String(Math.floor(rounded / 60) % 60).padStart(2, "0");
  return `${Math.floor(rounded / 3600)}:${minutes}:${String(rounded % 60).padStart(2, "0")}`;
}

test("double-clicking a timeline traverse expands it into a distance, slope, elevation and time profile", async ({
  page,
  mission,
  requestHandlers,
}) => {
  await mission.change((doc) => {
    doc.demFilePath = "traverse-profile.dem";
    doc.traverses[mission.ids.traverseA].traverseRate = null;
  });
  requestHandlers["/api/v1/terrain-profile/batch"] = (_url, init) => {
    const profiles = JSON.parse(String(init.body)).profiles as TerrainProfilePostData[];
    return Response.json({
      status: "success",
      data: profiles.map((profile) => ({
        status: "success",
        data: {
          elevationsMeters: profile.pathSegmentDistances.map(() => [100, 110, 120]),
          terrainSlopesDegrees: profile.pathSegmentDistances.map(() => [4, 5, 6]),
        },
      })),
    });
  };
  const before = await mission.read();
  const evaDurationMinutes = before.evas[mission.ids.evaA].duration;
  await mission.open();
  await selectPlanningEva(page, "Survey Alpha");

  // Double-clicking a station leaves the timeline in place.
  await doubleClickTimelineAt(page, evaDurationMinutes, 5 * 60);
  await expect.element(timelineCanvas(page)).toBeVisible();
  expect(store.getState().interface.timelineExpandedTraverseUuid).toBeNull();

  // "Alpha to Bravo" runs from 30 to 35 minutes.
  await doubleClickTimelineAt(page, evaDurationMinutes, 32.5 * 60);
  const profile = page.getByLabelText("Traverse Profile", { exact: true });
  await expect.element(profile).toBeVisible();
  await expect.element(profile.getByText("Alpha to Bravo", { exact: true })).toBeVisible();
  expect(timelineCanvas(page).query()).toBeNull();
  expect(store.getState().interface.timelineExpandedTraverseUuid).toBe(mission.ids.traverseA);

  await expect
    .poll(() => store.getState().terrainProfiles.profiles[mission.ids.traverseA]?.status)
    .toBe("ready");
  const segmentDistances =
    store.getState().terrainProfiles.profiles[mission.ids.traverseA].distances;
  expect(segmentDistances).toHaveLength(2);
  const totalDistance = segmentDistances.reduce((sum, distance) => sum + distance, 0);
  // Survey Alpha's 2 km/h traverse rate applies, since the traverse has none of its own.
  const totalSeconds = (totalDistance / 1000 / 2) * 3600;
  await expect
    .element(hoverValue(page, "Tot Distance (m)"))
    .toMatchTextContent(exactText(totalDistance.toFixed(0)));
  await expect
    .element(hoverValue(page, "Tot Time"))
    .toMatchTextContent(exactText(formatSeconds(totalSeconds)));

  // Hovering halfway along the graph reports half the distance and time, and moves the map marker.
  let pointerMoves = 0;
  await expect
    .poll(async () => {
      const bounds = profileCanvas(page).element().getBoundingClientRect();
      await commands.mapPointer(
        "move",
        bounds.x + 10 + (bounds.width - 85) * 0.5,
        bounds.y + 80 + (pointerMoves++ % 2)
      );
      return hoverValue(page, "Distance (m)").element().textContent;
    })
    .toBe((totalDistance * 0.5).toFixed(0));
  await expect
    .element(hoverValue(page, "Time"))
    .toMatchTextContent(exactText(formatSeconds(totalSeconds * 0.5)));
  await expect.element(hoverValue(page, "Rel Elev (m)")).toMatchTextContent(/^\d+$/);
  await expect.element(hoverValue(page, "Terrain Slope (°)")).toMatchTextContent(/^\d+\.\d$/);
  expect(store.getState().hover.mapItemUuid).toBe(mission.ids.traverseA);
  expect(store.getState().hover.sequenceItemPercentElapsed).toBeCloseTo(0.5, 1);

  // The back control returns to the EVA timeline.
  await page.getByLabelText("Back to Timeline", { exact: true }).click();
  await expect.element(timelineCanvas(page)).toBeVisible();
  expect(profile.query()).toBeNull();
  expect(store.getState().interface.timelineExpandedTraverseUuid).toBeNull();

  // Selecting another EVA leaves the expanded view of a traverse it does not contain.
  await doubleClickTimelineAt(page, evaDurationMinutes, 32.5 * 60);
  await expect.element(profile).toBeVisible();
  await selectPlanningEva(page, "Survey Bravo");
  await expect.element(timelineCanvas(page)).toBeVisible();
  expect(store.getState().interface.timelineExpandedTraverseUuid).toBeNull();

  // The expanded view is UI state only.
  expect(await mission.read()).toEqual(before);
});
