import { test, expect, reloadCurrentPageMock } from "./missionHarness";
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
    // The tab title comes from the catalog summary, since the document is not loaded
    expect(document.title).toBe(`${mission.name} - AEGIS`);
    expect(documentRequests).toEqual([]);
    expect(store.getState().mission.automergeUrl).toBeFalsy();

    // A late missionArchived announcement on a page that never loaded the document must not reload.
    await mission.emitServerSocketEvent("missionArchived", mission.id);
    expect(reloadCurrentPageMock).not.toHaveBeenCalled();

    // Another mission's unarchive does not reload; this mission's unarchive reloads the archived page.
    await mission.emitServerSocketEvent("missionUnarchived", mission.id + 1);
    expect(reloadCurrentPageMock).not.toHaveBeenCalled();
    await mission.emitServerSocketEvent("missionUnarchived", mission.id);
    expect(reloadCurrentPageMock).toHaveBeenCalledTimes(1);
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
    // The tab title comes from the catalog summary, since the document is not loaded
    expect(document.title).toBe(`${mission.name} - AEGIS`);
    expect(documentRequests).toEqual([]);
    expect(store.getState().mission.automergeUrl).toBeFalsy();

    await mission.emitServerSocketEvent("missionUnarchived", mission.id);
    expect(reloadCurrentPageMock).toHaveBeenCalledTimes(1);
  });

  test("archived message and logo fit a small viewport and stop growing at their maximum size", async ({
    page,
    mission,
  }) => {
    await mission.change((doc) => {
      doc.archivedAt = Date.now();
    });
    await page.viewport(480, 320);
    try {
      await mission.open({ waitForReady: false });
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

  test("dashboard shows the archived message when the mission is archived while it is open", async ({
    page,
    mission,
  }) => {
    await mission.openDashboard();

    await mission.change((doc) => {
      doc.archivedAt = Date.now();
    });

    await expect.element(page.getByText(/This mission has been archived/)).toBeVisible();
    await expect
      .element(page.getByText("No EVA is currently running.", { exact: true }))
      .not.toBeInTheDocument();
  });

  test("mission page reloads and shows the archived message when the server announces the archive", async ({
    page,
    mission,
  }) => {
    await mission.open();
    await expect
      .element(page.getByLabelText("missionNameHeader", { exact: true }))
      .toBeInTheDocument();

    // Another mission's announcement and an unarchive on an active mission do not affect this page.
    await mission.emitServerSocketEvent("missionArchived", mission.id + 1);
    await mission.emitServerSocketEvent("missionUnarchived", mission.id);
    await expect.element(page.getByText(/This mission has been archived/)).not.toBeInTheDocument();
    expect(reloadCurrentPageMock).not.toHaveBeenCalled();

    // The document is not changed, as when the archive change never reached this tab by sync.
    await mission.emitServerSocketEvent("missionArchived", mission.id);
    await expect.element(page.getByText(/This mission has been archived/)).toBeVisible();
    await expect
      .element(page.getByLabelText("missionNameHeader", { exact: true }))
      .not.toBeInTheDocument();
    expect(reloadCurrentPageMock).toHaveBeenCalledTimes(1);
    expect((await mission.read()).archivedAt).toBeNull();
  });

  test("dashboard reloads and shows the archived message when the server announces the archive", async ({
    page,
    mission,
  }) => {
    await mission.openDashboard();

    await mission.emitServerSocketEvent("missionArchived", mission.id);

    await expect.element(page.getByText(/This mission has been archived/)).toBeVisible();
    await expect
      .element(page.getByText("No EVA is currently running.", { exact: true }))
      .not.toBeInTheDocument();
    expect(reloadCurrentPageMock).toHaveBeenCalledTimes(1);
  });

  test("dashboard shows the archived message from the document when the catalog summary cannot be read", async ({
    page,
    mission,
    requestHandlers,
  }) => {
    await mission.change((doc) => {
      doc.archivedAt = Date.now();
    });
    requestHandlers[`/api/v1/missionCatalog/${mission.id}`] = () =>
      new Response("Service unavailable", { status: 503 });

    await mission.open({ path: `/dashboard/${mission.id}`, waitForReady: false });

    await expect.element(page.getByText(/This mission has been archived/)).toBeVisible();
    expect(store.getState().mission.automergeUrl).toBeTruthy();
  });
});
