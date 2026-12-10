import type { AutomergeUrl } from "@automerge/automerge-repo/slim";
import { globalValues } from "server/express/global";
import { getAutomergeDocListing } from "server/express/routes/docListing";
import { cleanupMaestro } from "server/maestro/v2/sockets-maestro-emitters";
import { getMaestroSocketRoomName } from "server/maestro/v2/sockets-maestro";
import { cleanupDust } from "server/dust/v1/sockets-dust-emitters";
import { getDustSocketRoomName } from "server/dust/v1/sockets-dust";
import { missionAccess } from "./missionAccess";
import { refreshMissionCatalog, missionDocumentsAreRetained } from "./missionCatalogRuntime";
import { releaseMissionDocument } from "./releaseMissionDocument";
import { clearMissionPresence } from "server/express/sockets";

const archiveRequests = new Map<number, Promise<boolean>>();

/** Serialize archive/unarchive requests, including handle lookup after a previous eviction. */
export async function archiveMission(
  missionId: number,
  archive: boolean,
  releaseRequest?: () => void
): Promise<boolean> {
  const previous = archiveRequests.get(missionId) ?? Promise.resolve();
  const request = previous
    .catch(() => {})
    .then(() => updateArchive(missionId, archive, releaseRequest));
  archiveRequests.set(missionId, request);
  try {
    return await request;
  } finally {
    if (archiveRequests.get(missionId) === request) archiveRequests.delete(missionId);
  }
}

async function updateArchive(
  missionId: number,
  archive: boolean,
  releaseRequest?: () => void
): Promise<boolean> {
  const repo = globalValues.automergeRepo;
  const listing = (await getAutomergeDocListing([missionId]))[0];
  if (!listing) return false;
  const handle = await repo.find<Mission>(listing.automergeUrl as AutomergeUrl);
  if (archive) {
    // Close the gate before saving so connected clients cannot race the archive change.
    missionAccess.setArchived(missionId, handle.documentId, true);
    missionAccess.disconnectDocument(repo, handle.documentId);
    clearMissionPresence(missionId);
    globalValues.maestroV2.socketio?.in(getMaestroSocketRoomName(missionId)).disconnectSockets();
    globalValues.dustV1.socketio?.in(getDustSocketRoomName(missionId)).disconnectSockets();

    // Disconnect handlers usually do this. Also cancel joins whose lookups are still in flight.
    if (
      globalValues.maestroV2.docListeners.has(missionId) ||
      globalValues.maestroV2.docHandles.has(missionId)
    )
      cleanupMaestro(missionId);
    if (
      globalValues.dustV1.docListeners.has(missionId) ||
      globalValues.dustV1.docHandles.has(missionId)
    )
      cleanupDust(missionId);
    globalValues.maestroV2.evaSubscriptions.delete(missionId);
    delete globalValues.maestroV2.visitorData[missionId];
    delete globalValues.dustV1.visitorData[missionId];
  }

  handle.change((mission) => {
    mission.archivedAt = archive ? Date.now() : null;
  });
  const document = handle.doc();
  await refreshMissionCatalog(repo, handle);
  if (archive) {
    await repo.flush([handle.documentId]);
    releaseRequest?.();
    // The maintenance sweep retries if another request still holds or changed the document.
    if (!missionDocumentsAreRetained() && handle.doc() === document) {
      await releaseMissionDocument(repo, handle.documentId);
    }
  } else {
    // Reopen access only after the enabled state has been persisted and indexed.
    missionAccess.setArchived(missionId, handle.documentId, false);
  }
  return true;
}
