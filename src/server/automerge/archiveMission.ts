import type { AutomergeUrl } from "@automerge/automerge-repo/slim";
import { globalValues } from "server/express/global";
import { getAutomergeDocListing } from "server/express/routes/docListing";
import {
  notifyMaestroArchiveChange,
  pauseMaestroForArchivedMission,
  resumeMaestroForUnarchivedMission,
} from "server/maestro/v2/sockets-maestro-emitters";
import {
  notifyDustArchiveChange,
  pauseDustForArchivedMission,
  resumeDustForUnarchivedMission,
} from "server/dust/v1/sockets-dust-emitters";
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
  if (archive) {
    // Stop Maestro and DUST before the first await so neither reads or writes the archived
    // document through its cached handle. This also cancels joins whose document lookups are
    // still in flight.
    pauseMaestroForArchivedMission(missionId);
    pauseDustForArchivedMission(missionId);
  }
  try {
    await refreshMissionCatalog(repo, handle);
  } finally {
    // Socket joins read the catalog after joining their room, so notify the rooms only after the
    // catalog is updated: a join either is in the room now or sees the updated catalog row.
    // The document is the source of truth, so the rooms are notified even if the catalog write
    // failed. Visitors stay in their rooms so they can be told when the archive status changes again.
    notifyMissionArchiveChange(missionId, archive);
    if (!archive) {
      await resumeMaestroForUnarchivedMission(missionId);
      await resumeDustForUnarchivedMission(missionId);
    }
    notifyMaestroArchiveChange(missionId, archive);
    notifyDustArchiveChange(missionId, archive);
  }
  if (!archive) return true;

  await repo.flush([handle.documentId]);
  releaseRequest?.();
  // The maintenance sweep retries if another request still holds or changed the document.
  if (!missionDocumentsAreRetained() && handle.doc() === document) {
    await releaseMissionDocument(repo, handle.documentId);
  }
  return true;
}
