import { test, expect } from "./missionHarness";
import store from "store";

/** Record the document listing request that starts loading the mission document. */
function recordMissionDocumentRequests(
  requestHandlers: Record<string, BrowserRequestHandler>
): string[] {
  const documentRequests: string[] = [];
  requestHandlers["/api/v1/docListing"] = (url) => {
    documentRequests.push(url.pathname);
    throw new Error(`Archived mission requested ${url.pathname}`);
  };
  return documentRequests;
}

test.describe("Archived missions", () => {
  test("mission page shows the archived message from the catalog without loading the document", async ({
    page,
    mission,
    requestHandlers,
  }) => {
    await mission.change((doc) => {
      doc.archivedAt = Date.now();
    });
    const documentRequests = recordMissionDocumentRequests(requestHandlers);

    await mission.open({ waitForReady: false });

    await expect.element(page.getByText(/This mission has been archived/)).toBeVisible();
    await expect
      .element(page.getByLabelText("missionNameHeader", { exact: true }))
      .not.toBeInTheDocument();
    expect(documentRequests).toEqual([]);
    expect(store.getState().mission.automergeUrl).toBeFalsy();
  });

  test("dashboard shows the archived message from the catalog without loading the document", async ({
    page,
    mission,
    requestHandlers,
  }) => {
    await mission.change((doc) => {
      doc.archivedAt = Date.now();
    });
    const documentRequests = recordMissionDocumentRequests(requestHandlers);

    await mission.open({ path: `/dashboard/${mission.id}`, waitForReady: false });

    await expect.element(page.getByText(/This mission has been archived/)).toBeVisible();
    await expect
      .element(page.getByText("No EVA is currently running.", { exact: true }))
      .not.toBeInTheDocument();
    // The dashboard header is not shown for an archived mission
    await expect.element(page.getByText("Mission", { exact: true })).not.toBeInTheDocument();
    expect(documentRequests).toEqual([]);
    expect(store.getState().mission.automergeUrl).toBeFalsy();
  });

  for (const route of ["mission", "dashboard"]) {
    test(`${route} archived message and logo fit a small viewport and stop growing at their maximum size`, async ({
      page,
      mission,
    }) => {
      await mission.change((doc) => {
        doc.archivedAt = Date.now();
      });
      await page.viewport(480, 320);
      try {
        await mission.open({ path: `/${route}/${mission.id}`, waitForReady: false });
        const message = page.getByText(/This mission has been archived/);
        const logo = page.getByAltText("EMSS Logo");

        await expect.element(message).toBeInViewport({ ratio: 1 });
        await expect.element(logo).toBeInViewport({ ratio: 1 });
        await expect
          .poll(() => (logo.element() as HTMLImageElement).getBoundingClientRect().height)
          .toBeGreaterThan(50);

        // In a large window the logo grows only up to its maximum height
        await page.viewport(1960, 1080);
        await expect
          .poll(() => (logo.element() as HTMLImageElement).getBoundingClientRect().height)
          .toBe(500);
        await expect.element(message).toBeInViewport({ ratio: 1 });
      } finally {
        await page.viewport(1960, 1080);
      }
    });
  }

  test("mission page loads the document when the catalog reports the mission is active", async ({
    page,
    mission,
  }) => {
    await mission.open();

    await expect.element(page.getByText(/This mission has been archived/)).not.toBeInTheDocument();
    expect(store.getState().mission.automergeUrl).toBeTruthy();
  });

  test("mission page still loads when the catalog summary cannot be read", async ({
    page,
    mission,
    requestHandlers,
  }) => {
    requestHandlers[`/api/v1/missionCatalog/${mission.id}`] = () =>
      new Response("Service unavailable", { status: 503 });

    await mission.open();

    await expect.element(page.getByText(/This mission has been archived/)).not.toBeInTheDocument();
  });
});
