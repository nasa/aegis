import type { AutomergeUrl, DocumentId, PeerId, Repo } from "@automerge/automerge-repo/slim";
import { parseAutomergeUrl } from "@automerge/automerge-repo/slim";
import { NodeWSServerAdapter } from "@automerge/automerge-repo-network-websocket";

/** Retain connection metadata only; archived missions must not require loading a document. */
class MissionAccess {
  private archivedMissions = new Set<number>();
  private archivedDocuments = new Set<DocumentId>();

  restoreArchives(listings: AutomergeDocListing[]): void {
    this.archivedMissions.clear();
    this.archivedDocuments.clear();
    for (const listing of listings) {
      this.setArchived(
        listing.missionId,
        parseAutomergeUrl(listing.automergeUrl as AutomergeUrl).documentId,
        true
      );
    }
  }

  isArchived(missionId: number): boolean {
    return this.archivedMissions.has(missionId);
  }

  setArchived(missionId: number, documentId: DocumentId, archived: boolean): void {
    if (archived) {
      this.archivedMissions.add(missionId);
      this.archivedDocuments.add(documentId);
    } else {
      this.archivedMissions.delete(missionId);
      this.archivedDocuments.delete(documentId);
    }
  }

  async canSync(documentId: DocumentId): Promise<boolean> {
    return !this.archivedDocuments.has(documentId);
  }

  disconnectDocument(repo: Repo, documentId: DocumentId): void {
    const peers: PeerId[] = repo.metrics().documents[documentId]?.peers ?? [];
    for (const peerId of peers) {
      for (const adapter of repo.networkSubsystem.adapters) {
        if (!(adapter instanceof NodeWSServerAdapter)) continue;
        const socket = adapter.sockets[peerId];
        if (!socket) continue;
        // Stop accepting queued messages immediately, before the close handshake finishes.
        delete adapter.sockets[peerId];
        adapter.emit("peer-disconnected", { peerId });
        socket.close(1008, "Mission archived");
      }
    }
  }
}

export const missionAccess = new MissionAccess();
