import { waitForTerrainCache } from "server/terrain/terrainProfileCache";
import type { Request, Response } from "express";
import express from "express";
import { hasPerms, emssTokenIsValid } from "utils/permissions";
import { getAutomergeDocListing } from "./docListing";
import { globalValues } from "../global";
import type { DocHandle, AutomergeUrl, DocumentId } from "@automerge/automerge-repo/slim";
import { serverLogger } from "utils/logging/serverLogger";
import { asError } from "@emss/utils";
import { generateBlankMission, missionHasLanderDependentEntities } from "store/storeUtils/mission";
import { Doc_Listing_db } from "server/database/models/doc_listing.model";
import type { RequiredEntityData } from "@mikro-orm/core";
import { deleteFile } from "server/file/file";
import { missionFieldsValidator } from "utils/validateSchemaServer";
import { createMissionSummary } from "server/automerge/missionCatalog";
import { refreshMissionCatalog } from "server/automerge/missionCatalogRuntime";
import { listMissionDems, readMissionDem } from "server/raster/missionDems";
import { applyMissionPlanet } from "operations/apply/apply-mission";
import { supportsUploadedGrid } from "utils/planets";

/**
 * Endpoint for working with the mission document in automerge
 */

const router = express.Router();

router.get("/dems", async (req: Request, res: Response): Promise<void> => {
  const missionId = Number(req.query.missionId);
  const routeName = "missionAutomerge/dems";
  const appUsername = req.session?.appUser?.username;
  if (!Number.isSafeInteger(missionId) || missionId <= 0) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge/dems:GET:rejectedInvalidMissionId",
      logLevel: "notice",
      httpMethod: "GET",
      responseStatus: 400,
      routeName,
      appUsername,
      message: "Invalid mission ID",
    });
    res.status(400).json({ status: "error", message: "Invalid mission ID" });
    return;
  }
  if (
    !hasPerms({
      missionId,
      permission: "edit",
      appUser: req.session?.appUser,
      emssToken: req.headers["emss-token"] as string,
    })
  ) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge/dems:GET:unauthorizedRequestMissingEditPermission",
      logLevel: "warning",
      httpMethod: "GET",
      responseStatus: 401,
      routeName,
      appUsername,
      missionId,
      message: "Unauthorized",
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  try {
    if (!(await getAutomergeMissionHandle(missionId))) {
      serverLogger.apiRoute({
        logId: "api-route:missionAutomerge/dems:GET:missionDocumentNotFound",
        logLevel: "notice",
        httpMethod: "GET",
        responseStatus: 404,
        routeName,
        appUsername,
        missionId,
        message: "Mission not found",
      });
      res.status(404).json({ status: "failure", message: "Mission not found" });
      return;
    }
    const dems = await listMissionDems(missionId);
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge/dems:GET:listedMissionDems",
      logLevel: "info",
      httpMethod: "GET",
      responseStatus: 200,
      routeName,
      appUsername,
      missionId,
      message: "Listed mission DEM files",
    });
    res.json({ status: "success", data: dems });
  } catch (error) {
    const cause = asError(error);
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge/dems:GET:failedToListMissionDems",
      logLevel: "error",
      httpMethod: "GET",
      responseStatus: 500,
      routeName,
      appUsername,
      missionId,
      message: "Could not list mission DEM files",
      error: cause,
    });
    res.status(500).json({ status: "error", message: cause.message });
  }
});

// Await persistence and summary creation so an immediate admin-list refresh sees the archive change.
router.post("/archive", async (req: Request, res: Response) => {
  const { missionId, archive } = req.body ?? {};
  if (!Number.isInteger(missionId) || missionId <= 0 || typeof archive !== "boolean") {
    res.status(400).json({ status: "failure", message: "Invalid mission ID or archive flag" });
    return;
  }
  if (
    !hasPerms({
      missionId,
      permission: "edit",
      appUser: req.session?.appUser,
      emssToken: req.headers["emss-token"] as string,
    })
  ) {
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  try {
    const handle = await getAutomergeMissionHandle(missionId);
    if (!handle) {
      res.status(404).json({ status: "failure", message: "Mission not found" });
      return;
    }
    handle.change((mission) => {
      mission.archivedAt = archive ? Date.now() : null;
    });
    await refreshMissionCatalog(globalValues.automergeRepo, handle);
    res.json({ status: "success", message: "Mission archive status updated" });
  } catch (error) {
    serverLogger.error(
      {
        logId: "api-route:missionAutomerge/archive:POST:failedToUpdateMissionArchiveStatus",
        logValue: "Could not archive mission",
      },
      asError(error)
    );
    res.status(500).json({ status: "error", message: "Could not archive mission" });
  }
});

/**
 * Get all mission automerge documents the caller has permission to view.
 * Explicit full-document export. Lists should use missionCatalog instead so they do not
 * materialize every historical document. Kept for existing consumers of this API.
 */
router.get("/", async (req: Request, res: Response): Promise<void> => {
  const emssToken = req.headers["emss-token"] as string;
  const viewPermission =
    req.session?.appUser?.isSuperAdmin ||
    req.session?.appUser?.permissionList?.find((p) => p.permissions.view)?.permissions.view ||
    emssTokenIsValid(emssToken);
  if (!viewPermission) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge:GET:unauthorizedRequestMissingViewPermission",
      logLevel: "warning",
      httpMethod: "GET",
      responseStatus: 401,
      routeName: "missionAutomerge",
      appUsername: req.session?.appUser?.username,
      message: "Unauthorized",
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  try {
    let missionIds: number[] | undefined;
    if (!req.session?.appUser?.isSuperAdmin && !emssTokenIsValid(emssToken)) {
      missionIds = req.session.appUser.permissionList.flatMap((p) =>
        p.permissions.view ? [p.missionId] : []
      );
    }
    const missions = await getAutomergeMissions(missionIds);
    res.status(200).json({ status: "success", message: "missions retrieved", data: missions });
  } catch (e) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge:GET:failedToRetrieveMissions",
      logLevel: "error",
      httpMethod: "GET",
      responseStatus: 500,
      routeName: "missionAutomerge",
      appUsername: req.session?.appUser?.username,
      message: `Error processing the GET request ${e}`,
      error: asError(e),
    });
    res.status(500).json({ status: "error", message: `Error processing the GET request ${e}` });
  }
});

/**
 * Create a new mission automerge document, this will also add to the document listing table
 * This endpoint should NOT be used to modify the mission automerge document,
 *  modifications should be done directly using automerge document hooks
 *  and change functions
 */
router.post("/", async (req: Request, res: Response): Promise<void> => {
  const emssToken = req.headers["emss-token"] as string;
  const createPermissions = hasPerms({
    missionId: null,
    permission: "edit",
    appUser: req.session.appUser,
    emssToken,
  });
  if (!createPermissions) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge:POST:unauthorizedRequestMissingCreatePermission",
      logLevel: "warning",
      httpMethod: "POST",
      responseStatus: 401,
      routeName: "missionAutomerge",
      appUsername: req.session?.appUser?.username,
      missionId: null,
      message: "Unauthorized",
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }

  try {
    //perform the create
    const createResponse: AutomergeDocListing = await createAutomergeMission();

    //check response
    if (!createResponse) {
      res.status(500).json({
        status: "error",
        message: "Create response did not return a value",
        data: null,
      });
      return;
    }
    res.status(200).json({
      status: "success",
      message: "Automerge mission document created",
      data: createResponse,
    });
  } catch (e) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge:POST:unexpectedErrorCreatingMission",
      logLevel: "error",
      httpMethod: "POST",
      responseStatus: 500,
      routeName: "missionAutomerge",
      appUsername: req.session?.appUser?.username,
      missionId: null,
      message: `Error processing the POST request ${e}`,
      error: asError(e),
    });
    res.status(500).json({ status: "error", message: `Error processing the POST request ${e}` });
  }
});

/**
 * Apply a subset of GIS/setup fields to an existing mission's automerge document.
 *
 * Mission entity data lives only in automerge (mutated in-browser via doc hooks), so
 * external tooling normally cannot set projection/DEM/lander metadata over HTTP. This
 * route loads the server-side doc handle and applies an allow-listed set of fields in a
 * single change(). It does NOT accept entity collections — use the websocket repo for those.
 * Access uses the standard mission edit permission: a valid EMSS token, a super-admin
 * session, or an authenticated user session with edit permission for the mission.
 * Projection and action-system configuration additionally requires an admin role.
 *
 * Mounted as a POST sub-route so it never collides with the create
 * endpoint above and keeps the API to GET/POST/DELETE verbs.
 */
router.post("/fields", async (req: Request, res: Response): Promise<void> => {
  const { missionId, fields } = (req.body ?? {}) as MissionFieldsUpdateRequest;
  const emssToken = req.headers["emss-token"] as string;

  const editPermission = hasPerms({
    missionId,
    permission: "edit",
    appUser: req.session.appUser,
    emssToken,
  });
  if (!editPermission) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge/fields:POST:unauthorizedRequestMissingEditPermission",
      logLevel: "warning",
      httpMethod: "POST",
      responseStatus: 401,
      routeName: "missionAutomerge/fields",
      appUsername: req.session?.appUser?.username,
      missionId,
      message: "Unauthorized",
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }

  if (!Number.isSafeInteger(missionId) || missionId <= 0) {
    res.status(400).json({ status: "error", message: "Invalid mission ID" });
    return;
  }
  if (!fields || typeof fields !== "object") {
    res.status(400).json({ status: "error", message: "No fields provided in request body" });
    return;
  }

  try {
    const handle = await getAutomergeMissionHandle(missionId);
    if (!handle) {
      res.status(404).json({ status: "failure", message: `Mission ${missionId} not found` });
      return;
    }

    if (!missionFieldsValidator(fields)) {
      res.status(400).json({
        status: "error",
        message: "Invalid mission fields",
        data: missionFieldsValidator.errors,
      });
      return;
    }

    const applied = Object.keys(fields) as (keyof MissionFields)[];
    if (applied.length === 0) {
      res.status(400).json({
        status: "error",
        message: "No mission fields provided",
      });
      return;
    }

    const adminOnlyFields: (keyof MissionFields)[] = [
      "actionSystemVersion",
      "projIsCustom",
      "projEpsg",
      "projProj4String",
      "projBoundsMinX",
      "projBoundsMinY",
      "projBoundsMaxX",
      "projBoundsMaxY",
      "projOriginX",
      "projOriginY",
      "projResZoomLevel",
      "projResUnitsPerPixel",
      "planet",
      "earthGridLabelScheme",
    ];
    const changesAdminOnlyFields = applied.some((field) => adminOnlyFields.includes(field));
    const hasAdminRole =
      req.session?.appUser?.isAdmin ||
      req.session?.appUser?.isSuperAdmin ||
      emssTokenIsValid(emssToken);
    if (changesAdminOnlyFields && !hasAdminRole) {
      serverLogger.apiRoute({
        logId: "mission-automerge:post:unauthorized",
        logLevel: "warning",
        httpMethod: "POST",
        responseStatus: 401,
        routeName: "missionAutomerge/fields",
        appUsername: req.session?.appUser?.username,
        missionId,
        message: "Unauthorized",
      });
      res.status(401).json({ status: "failure", message: "Unauthorized" });
      return;
    }

    const mission = handle.doc();
    const requestedLanderLocation = fields.landerLocation;
    const landerLocationChanged =
      requestedLanderLocation !== undefined &&
      (mission.landerLocation?.lat !== requestedLanderLocation.lat ||
        mission.landerLocation?.lng !== requestedLanderLocation.lng ||
        mission.landerLocation?.alt !== requestedLanderLocation.alt);

    if (landerLocationChanged && missionHasLanderDependentEntities(mission)) {
      res.status(409).json({
        status: "failure",
        message:
          "landerLocation cannot be changed through this endpoint after lander-dependent assets exist; use the Automerge lander-location update workflow",
      });
      return;
    }

    let demResolution: number | null | undefined;
    if (fields.demFilePath !== undefined) {
      try {
        demResolution = fields.demFilePath
          ? (await readMissionDem(missionId, fields.demFilePath)).resolution
          : null;
      } catch (error) {
        const cause = asError(error);
        serverLogger.apiRoute({
          logId: "api-route:missionAutomerge/fields:POST:rejectedInvalidMissionDem",
          logLevel: "notice",
          httpMethod: "POST",
          responseStatus: 400,
          routeName: "missionAutomerge/fields",
          appUsername: req.session?.appUser?.username,
          missionId,
          message: `Invalid DEM: ${cause.message}`,
        });
        res.status(400).json({ status: "error", message: `Invalid DEM: ${cause.message}` });
        return;
      }
    }

    handle.change((m: Mission) => {
      const demChanged =
        fields.demFilePath !== undefined &&
        (fields.demFilePath !== m.demFilePath || demResolution !== m.demResolution);
      if (fields.planet !== undefined) applyMissionPlanet(m, fields.planet);
      Object.assign(m, fields);
      if (!supportsUploadedGrid(m)) m.serverFileGrid = null;
      if (demResolution !== undefined) m.demResolution = demResolution;
      if (demChanged || landerLocationChanged) m.landerElevationMeters = null;
      m.updatedAt = new Date().getTime();
    });

    res.status(200).json({
      status: "success",
      message: `Mission ${missionId} updated (${applied.join(", ")})`,
      data: handle.doc(),
    });
  } catch (e) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge/fields:POST:unexpectedErrorUpdatingMissionFields",
      logLevel: "error",
      httpMethod: "POST",
      responseStatus: 500,
      routeName: "missionAutomerge/fields",
      appUsername: req.session?.appUser?.username,
      missionId,
      message: `Error processing the POST request ${e}`,
      error: asError(e),
    });
    res.status(500).json({ status: "error", message: `Error processing the POST request ${e}` });
  }
});

// delete the automerge document, the doc listing, and the backup copy in the DB
router.delete("/", async (req: Request, res: Response): Promise<void> => {
  const { missionIds } = req.body as MissionDeleteRequest;
  const emssToken = req.headers["emss-token"] as string;

  // Must have edit permission the mission ids
  for (const missionIdToDelete of missionIds) {
    if (!missionIdToDelete || isNaN(missionIdToDelete)) {
      serverLogger.apiRoute({
        logId: "api-route:missionAutomerge:DELETE:rejectedInvalidMissionIdInDeleteList",
        logLevel: "notice",
        httpMethod: "DELETE",
        responseStatus: 400,
        routeName: "missionAutomerge",
        missionId: missionIdToDelete,
        appUsername: req.session?.appUser?.username,
        message: "Invalid mission Id",
      });
      res.status(400).json({ status: "error", message: "Invalid mission ID" });
      return;
    }

    const canEditThisMission = hasPerms({
      missionId: missionIdToDelete,
      permission: "edit",
      appUser: req.session.appUser,
      emssToken,
    });
    if (!canEditThisMission) {
      serverLogger.apiRoute({
        logId:
          "api-route:missionAutomerge:DELETE:unauthorizedRequestMissingEditPermissionForMission",
        logLevel: "warning",
        httpMethod: "DELETE",
        responseStatus: 401,
        routeName: "missionAutomerge",
        appUsername: req.session?.appUser?.username,
        missionId: missionIdToDelete,
        message: "Unauthorized",
      });
      res.status(401).json({ status: "failure", message: "Unauthorized" });
      return;
    }
  }

  try {
    // delete the automerge doc, the listing, and the backup copy in the DB
    const deletedMissionIds: number[] = await deleteAutomergeMissions(missionIds);
    if (deletedMissionIds.length > 0) {
      res.status(200).json({
        status: "success",
        message: "Mission deleted from automerge, the document listing, and the backup database",
      });
    } else {
      serverLogger.apiRoute({
        logId: "api-route:missionAutomerge:DELETE:missionRecordNotFoundNothingDeleted",
        logLevel: "notice",
        httpMethod: "DELETE",
        responseStatus: 404,
        routeName: "missionAutomerge",
        appUsername: req.session?.appUser?.username,
        missionId: null,
        uuids: missionIds?.map((id) => id.toString()),
        message: "No record found. Nothing deleted",
      });
      res.status(404).json({
        status: "failure",
        message: "No record found. Nothing deleted",
      });
    }
  } catch (e) {
    serverLogger.apiRoute({
      logId: "api-route:missionAutomerge:DELETE:unexpectedErrorDeletingMissions",
      logLevel: "error",
      httpMethod: "DELETE",
      responseStatus: 500,
      routeName: "missionAutomerge",
      appUsername: req.session?.appUser?.username,
      missionId: null,
      uuids: missionIds?.map((e) => e.toString()),
      message: `Error processing the DELETE request ${e}`,
      error: asError(e),
    });
    res.status(500).json({ status: "error", message: "Error processing the DELETE request" });
  }
});

export default router;

/**
 * Get the automerge document handle for a single mission.
 * @param missionId The ID of the mission to get the handle for
 * @returns The doc handle, or null if the mission is not found
 */
export async function getAutomergeMissionHandle(
  missionId: number
): Promise<DocHandle<Mission> | null> {
  const listings = await getAutomergeDocListing([missionId]);
  if (!listings.length) return null;
  const handle = await globalValues.automergeRepo.find<Mission>(
    listings[0].automergeUrl as AutomergeUrl
  );
  await handle.whenReady();
  return handle;
}

/**
 * Get automerge document for mission ids.
 * This will query the automerge doc listing to find the URLs for the docs and
 * then load the documents from the repo sequentially within this request.
 * @param missionIds Ids for the missions. If no id is provided it will return all missions
 */
export async function getAutomergeMissions(missionIds?: number[]): Promise<Mission[]> {
  const automergeListings = await getAutomergeDocListing(missionIds);
  const missionsToReturn: Mission[] = [];
  for (const listing of automergeListings) {
    try {
      const handle = await globalValues.automergeRepo.find<Mission>(
        listing.automergeUrl as AutomergeUrl
      );
      await handle.whenReady();
      missionsToReturn.push(handle.doc());
    } catch (error) {
      // A concurrent deletion removes the listing before deleting its document.
      if ((await getAutomergeDocListing([listing.missionId])).length > 0) throw error;
    }
  }

  return missionsToReturn;
}

/** Create the document, register its stable mission ID and initialize its catalog entries. */
export async function createAutomergeMission(
  sourceMission?: Mission // optional mission definition to create from
): Promise<AutomergeDocListing> {
  // create new mission automerge doc and add it to the doc listing table
  const newMission: Mission = sourceMission || generateBlankMission();
  const missionDocHandle = globalValues.automergeRepo.create<Mission>(newMission);
  await missionDocHandle.whenReady();
  const docListing: Partial<AutomergeDocListing> = {
    automergeUrl: missionDocHandle.url,
  };

  const em = globalValues.orm.em;
  // Add a new automerge listing record and get a new mission ID
  // TODO - this should be wrapped in a retry logic for optimistic locking
  const dbReference = em.create(
    Doc_Listing_db,
    docListing as RequiredEntityData<DocListing_db_type>
  );
  // Have to both persist and flush in order to get the new mission id back
  await em.persist(dbReference).flush();

  // This mission in automerge didn't have an ID yet.
  // Assign it the one from our newly inserted record
  missionDocHandle.change((m: Mission) => {
    m.id = dbReference.missionId;
  });

  // Use the caller's entity manager: duplication can create the listing inside a transaction.
  await createMissionSummary(globalValues.automergeRepo, missionDocHandle, em);
  return dbReference as AutomergeDocListing;
}

/**
 * Deletes automerge doc from the repo, also remove the doc listing.
 * Also deletes the mission from the backup database
 * @param missionIds mission IDs to delete
 * @returns the ids of the deleted mission ids
 */
export async function deleteAutomergeMissions(missionIds: number[]): Promise<number[]> {
  const deletedMissionIds = [];

  const em = globalValues.orm.em;
  for (const missionId of missionIds) {
    // delete from automerge table
    const entity = await em.findOne(Doc_Listing_db, { missionId });
    if (!entity) continue;
    const automergeUrl = entity.automergeUrl as AutomergeUrl;
    if (entity) em.remove(entity);
    await em.flush();

    // delete the doc handler the server is holding
    const allHandles: Record<DocumentId, DocHandle<unknown>> = globalValues.automergeRepo.handles;
    for (const docId in allHandles) {
      if (docId === automergeUrl.toString().slice(10)) {
        allHandles[docId as DocumentId].delete();
        break;
      }
    }
    // delete the doc from the automerge repo storage system
    globalValues.automergeRepo.delete(automergeUrl as AutomergeUrl);

    await waitForTerrainCache(missionId);

    // delete from files
    await deleteFile(`missionFiles/${missionId.toString()}`);

    deletedMissionIds.push(missionId);
  }

  return deletedMissionIds;
}
