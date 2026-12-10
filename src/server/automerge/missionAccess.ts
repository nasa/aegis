import type { AutomergeUrl, DocumentId, PeerId, Repo } from "@automerge/automerge-repo/slim";
import { parseAutomergeUrl } from "@automerge/automerge-repo/slim";
import { NodeWSServerAdapter } from "@automerge/automerge-repo-network-websocket";

/** Retain connection metadata only; archived missions must not require loading a document. */
class MissionAccess {
  private archivedMissions = new Map<number, DocumentId>();
  private archivedDocuments = new Set<DocumentId>();
  private peerDocuments = new Map<PeerId, Set<DocumentId>>();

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
      this.archivedMissions.set(missionId, documentId);
      this.archivedDocuments.add(documentId);
    } else {
      this.archivedMissions.delete(missionId);
      this.archivedDocuments.delete(documentId);
    }
  }

  async canSync(documentId: DocumentId): Promise<boolean> {
    return !this.archivedDocuments.has(documentId);
  }

  recordSyncPeer(peerId: PeerId, documentId: DocumentId): void {
    if (this.archivedDocuments.has(documentId)) return;
    const documents = this.peerDocuments.get(peerId) ?? new Set<DocumentId>();
    documents.add(documentId);
    this.peerDocuments.set(peerId, documents);
  }

  forgetPeer(peerId: PeerId): void {
    this.peerDocuments.delete(peerId);
  }

  disconnectDocument(repo: Repo, documentId: DocumentId): void {
    for (const [peerId, documents] of this.peerDocuments) {
      if (!documents.has(documentId)) continue;
      for (const adapter of repo.networkSubsystem.adapters) {
        if (!(adapter instanceof NodeWSServerAdapter)) continue;
        const socket = adapter.sockets[peerId];
        if (!socket) continue;
        // Stop accepting queued messages immediately, before the close handshake finishes.
        delete adapter.sockets[peerId];
        adapter.emit("peer-disconnected", { peerId });
        socket.close(1008, "Mission archived");
      }
      this.forgetPeer(peerId);
    }
  }
}

export const missionAccess = new MissionAccess();
