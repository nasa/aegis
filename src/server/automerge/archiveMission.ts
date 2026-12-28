import type { AutomergeUrl } from "@automerge/automerge-repo/slim";
import { globalValues } from "server/express/global";
import { getAutomergeDocListing } from "server/express/routes/docListing";
import { cleanupMaestro } from "server/maestro/v2/sockets-maestro-emitters";
import { getMaestroSocketRoomName } from "server/maestro/v2/sockets-maestro";
import { cleanupDust } from "server/dust/v1/sockets-dust-emitters";
import { getDustSocketRoomName } from "server/dust/v1/sockets-dust";
import { refreshMissionCatalog, missionDocumentsAreRetained } from "./missionCatalogRuntime";
import { releaseMissionDocument } from "./releaseMissionDocument";
import { notifyMissionArchiveChange } from "server/express/sockets";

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

  // The Automerge network adapter reads archivedAt from the loaded document, so it refuses
  // document messages from the next message on. Connected clients receive the change by sync.
  handle.change((mission) => {
    mission.archivedAt = archive ? Date.now() : null;
  });
  const document = handle.doc();
  await refreshMissionCatalog(repo, handle);
  if (!archive) {
    notifyMissionArchiveChange(missionId, false);
    return true;
  }

  // Socket joins read the catalog after joining their room, so notify or disconnect them only
  // after the catalog is updated: a join either is in the room now or sees the archived row.
  notifyMissionArchiveChange(missionId, true);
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

  await repo.flush([handle.documentId]);
  releaseRequest?.();
  // The maintenance sweep retries if another request still holds or changed the document.
  if (!missionDocumentsAreRetained() && handle.doc() === document) {
    await releaseMissionDocument(repo, handle.documentId);
  }
  return true;
}
