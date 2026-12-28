import { NodeWSServerAdapter } from "@automerge/automerge-repo-network-websocket";
import WebSocket, { type WebSocketServer } from "isomorphic-ws";
import type { IncomingMessage, Server as HttpServer } from "http";
import type { Request, Response } from "express";
import { cbor } from "@automerge/automerge-repo/slim";
import type { DocHandle, DocumentId, Message, PeerId } from "@automerge/automerge-repo/slim";
import { decodeSyncMessage } from "@automerge/automerge/slim";
import { App_User_db, Doc_Listing_db } from "server/database/models/_allModels";
import { appSession } from "server/express/appSession";
import { globalValues } from "server/express/global";
import { missionIsArchivedInCatalog } from "server/automerge/missionCatalog";
import { hasPerms } from "utils/permissions";
import { serverLogger } from "utils/logging/serverLogger";

/**
 * Authenticates an Automerge WebSocket upgrade request. The shared `aegis-session` cookie is read
 * from the request; the user row and its permission list are loaded once per connection. Editing
 * or deleting a user closes that user's open connections (see
 * {@link AuthorizedNetworkAdapter.closeSocketsForUsers}), so the client reloads and reads the
 * current row. Returns the snapshot to bind to the connection, or null when the upgrade must be
 * refused.
 */
export const authenticateAutomergeUpgrade = async (
  request: IncomingMessage
): Promise<AppUser | null> => {
  // cookie-session may write Set-Cookie headers when clearing an invalid signature; give it a
  // response that discards headers because raw upgrade requests have no HTTP response object.
  const headerDiscardingResponse = {
    getHeader: (): undefined => undefined,
    setHeader: (): void => {},
    writeHead: (): void => {},
  } as unknown as Response;
  // cookie-session runs synchronously; its callback fires before we read the session.
  await new Promise<void>((resolve, reject) => {
    try {
      appSession(request as Request, headerDiscardingResponse, () => resolve());
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
  const sessionUser = (request as Request).session?.appUser;
  const persistedUser =
    typeof sessionUser?.id === "number"
      ? await globalValues.orm.em.fork().findOne(App_User_db, { id: sessionUser.id })
      : null;
  if (!persistedUser) {
    return null;
  }
  // The snapshot is fixed for the lifetime of the connection.
  return {
    id: persistedUser.id,
    username: persistedUser.username,
    isAdmin: persistedUser.isAdmin,
    isSuperAdmin: persistedUser.isSuperAdmin,
    permissionList: persistedUser.permissionList ?? [],
  };
};

/**
 * Attaches the HTTP `upgrade` listener for `/api/automergeSocket/` that enforces the server epoch
 * gate (426) and `aegis-session` cookie authentication (401) before handing the socket to `wss`.
 * Non-Automerge paths are ignored so Socket.IO can share the same HTTP server.
 */
export const attachAutomergeUpgradeHandler = (
  server: HttpServer,
  wss: WebSocketServer,
  networkAdapter: AuthorizedNetworkAdapter,
  serverEpochUuid: string
): void => {
  server.on("upgrade", (request, socket, head) => {
    let url: URL;
    try {
      // request.url is always origin-relative, so a placeholder base is required.
      url = new URL(request.url ?? "", "http://localhost");
    } catch {
      return;
    }

    // Socket.IO shares this upgrade event, so only look for the automerge socket
    // and leave everything else alone.
    if (url.pathname !== "/api/automergeSocket/") return;

    // Node detaches its HTTP socket error listener once an upgrade begins; guard the socket while
    // we handle the epoch check and async DB authentication so a client reset cannot crash the API.
    const handleUpgradeSocketError = (): void => {
      socket.destroy();
    };
    socket.on("error", handleUpgradeSocketError);

    // The client appends ?serverEpochUuid=<value> from the version it was served
    // at page load. A missing or stale value means the tab predates the current
    // server, so the upgrade is refused
    const clientEpoch = url.searchParams.get("serverEpochUuid");
    if (clientEpoch !== serverEpochUuid) {
      const forwardedFor = request.headers["x-forwarded-for"];
      const clientIp =
        (Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor?.split(",")[0]?.trim()) ??
        request.socket.remoteAddress ??
        "(unknown)";
      serverLogger.warning({
        logId:
          "server:automergeUpgradeHandler:rejectedAutomergeWebSocketUpgradeDueToServerEpochMismatchOrMissingEpoch",
        logValue: `Rejected automerge upgrade (${
          clientEpoch ? "epoch mismatch" : "no epoch supplied"
        }). client epoch: ${clientEpoch ?? "(missing)"}, server epoch: ${serverEpochUuid}, client ip: ${clientIp}.`,
      });
      if (!socket.destroyed && socket.writable) {
        socket.write("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
      }
      socket.destroy();
      return;
    }

    // Authenticate the connection with the shared `aegis-session` cookie. The user row and its
    // permissions are read once per connection; editing or deleting the user closes the connection
    // (including upgrades in flight during the edit) so the client reloads with current permissions.
    const revocationGenerationBeforeAuth = networkAdapter.revocationGeneration;
    (async () => {
      try {
        const appUser = await authenticateAutomergeUpgrade(request);
        if (socket.destroyed || !socket.writable) return;
        if (!appUser) {
          serverLogger.warning({
            logId:
              "server:automergeUpgradeHandler:rejectedAutomergeWebSocketUpgradeMissingPersistedSession",
            logValue: "Rejected automerge upgrade (no persisted user for the session).",
          });
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        // ws installs its own socket error listener inside handleUpgrade.
        socket.off("error", handleUpgradeSocketError);
        wss.handleUpgrade(request, socket, head, (ws) => {
          // If the user was edited or deleted while authentication was in flight, close with 1008
          // just like already-open sockets so the client does not keep the stale snapshot.
          if (networkAdapter.wasUserRevokedSince(appUser.id, revocationGenerationBeforeAuth)) {
            ws.close(1008);
            return;
          }
          networkAdapter.authorize(ws, appUser);
          wss.emit("connection", ws, request);
        });
      } catch (error) {
        serverLogger.error(
          {
            logId: "server:automergeUpgradeHandler:failedToAuthenticateAutomergeWebSocketUpgrade",
            logValue: "Failed to authenticate the automerge websocket upgrade; closing the socket.",
          },
          error instanceof Error ? error : new Error(String(error))
        );
        socket.destroy();
      }
    })();
  });
};

/**
 * WebSocket server network adapter that enforces per-mission authorization on the Automerge
 * sync socket. Each connection is bound to an authenticated {@link AppUser} snapshot (see
 * {@link AuthorizedNetworkAdapter.authorize}) and every message carrying a `documentId` is checked
 * against the mission's permissions in `Doc_Listing_db`. Users without view permission receive
 * `doc-unavailable`, as do non-change messages for archived missions (pushing changes to an
 * archived mission closes the socket with 1008 `"Mission archived"` so the client reloads and
 * discards unaccepted local edits); view-only users may read and sync but cannot push changes
 * (their socket is closed with 1008) and cannot publish ephemeral messages. Editing or deleting a
 * user closes that user's sockets so a revoked permission does not outlive the change.
 */
export class AuthorizedNetworkAdapter extends NodeWSServerAdapter {
  /** The authenticated user for each socket, fixed for the connection's lifetime. */
  #authorizedUsers = new WeakMap<WebSocket, AppUser>();
  /** Per-socket cache of per-document permission lookups (null for an unknown document); the database is hit at most once per document per socket. */
  #permissionCaches = new WeakMap<WebSocket, Map<string, Promise<Permission | null>>>();
  /** Per-socket promise queue serializing message processing so messages stay in the order they arrived. */
  #messageQueues = new WeakMap<WebSocket, Promise<void>>();
  /** Open sockets of each persisted user, so editing or deleting the user can close them. */
  #socketsByUserId = new Map<number, Set<WebSocket>>();
  /** Monotonic counter bumped on every user revocation so in-flight upgrades detect concurrent edits. */
  #revocationGeneration = 0;
  /** The latest revocation generation recorded for each edited or deleted user id. */
  #userRevocationGeneration = new Map<number, number>();

  /** Current revocation generation; capture before starting async upgrade authentication. */
  get revocationGeneration(): number {
    return this.#revocationGeneration;
  }

  /** True when the given user was passed to {@link closeSocketsForUsers} after `sinceGeneration`. */
  wasUserRevokedSince(userId: number, sinceGeneration: number): boolean {
    return (this.#userRevocationGeneration.get(userId) ?? 0) > sinceGeneration;
  }

  /**
   * Associates an authenticated user with a socket. Called once per connection, before the
   * `connection` event is emitted, so no message can be processed before the user is known.
   */
  authorize(socket: WebSocket, appUser: AppUser): void {
    this.#authorizedUsers.set(socket, appUser);
    let userSockets = this.#socketsByUserId.get(appUser.id);
    if (!userSockets) {
      userSockets = new Set();
      this.#socketsByUserId.set(appUser.id, userSockets);
    }
    userSockets.add(socket);
    socket.once("close", () => {
      userSockets.delete(socket);
      if (userSockets.size === 0 && this.#socketsByUserId.get(appUser.id) === userSockets) {
        this.#socketsByUserId.delete(appUser.id);
      }
    });
  }

  /**
   * Closes every open socket of the given users with 1008 and marks them revoked so in-flight
   * upgrades that read an older user row are also closed with 1008. Called after a user is edited
   * or deleted: the permission snapshot and per-document cache of an open socket are not
   * refreshed, so the client reloads and reads the current user row (or is refused with 401 when
   * the user was deleted). Returns the number of sockets closed.
   */
  closeSocketsForUsers(userIds: number[]): number {
    if (userIds.length > 0) {
      this.#revocationGeneration += 1;
    }
    let closedSocketCount = 0;
    for (const userId of userIds) {
      this.#userRevocationGeneration.set(userId, this.#revocationGeneration);
      const userSockets = this.#socketsByUserId.get(userId);
      if (!userSockets) continue;
      this.#socketsByUserId.delete(userId);
      for (const socket of userSockets) {
        try {
          socket.close(1008);
          closedSocketCount++;
        } catch {
          // The socket is already closed or closing; nothing left to do.
        }
      }
    }
    return closedSocketCount;
  }

  override receiveMessage(messageBytes: Uint8Array, socket: WebSocket): void {
    // Chain onto the socket's queue so permission lookups do not reorder messages.
    const previous = this.#messageQueues.get(socket) ?? Promise.resolve();
    const next = previous
      .then(() => this.#processMessage(messageBytes, socket))
      .catch((error: unknown) => {
        serverLogger.error(
          {
            logId: "server:authorizedNetworkAdapter:failedToProcessMessageClosingSocket",
            logValue: "Failed to process an automerge network message; closing the socket.",
          },
          error instanceof Error ? error : new Error(String(error))
        );
        try {
          socket.close(1011);
        } catch {
          // The socket is already closed or closing; nothing left to do.
        }
      });
    this.#messageQueues.set(socket, next);
  }

  async #processMessage(messageBytes: Uint8Array, socket: WebSocket): Promise<void> {
    if (socket.readyState !== WebSocket.OPEN) return;
    const appUser = this.#authorizedUsers.get(socket);
    if (!appUser) {
      serverLogger.warning({
        logId: "server:authorizedNetworkAdapter:closedSocketWithoutAuthenticatedUser",
        logValue: "Closed an automerge socket with no authenticated user.",
      });
      socket.close();
      return;
    }

    let message: Message | undefined;
    try {
      const decoded = cbor.decode(messageBytes) as Message | undefined;
      if (
        decoded &&
        typeof decoded === "object" &&
        typeof decoded.type === "string" &&
        typeof decoded.senderId === "string"
      ) {
        message = decoded;
      }
    } catch {
      message = undefined;
    }
    if (!message) {
      serverLogger.warning({
        logId: "server:authorizedNetworkAdapter:closedSocketOnUndecodableOrMalformedMessage",
        logValue: "Closed an automerge socket that sent an undecodable or malformed message.",
        appUsername: appUser.username,
      });
      socket.close();
      return;
    }

    if (message.type === "join") {
      // The peer id is bound to the first socket that claims it; a different socket reusing it
      // must not take over the bound connection.
      const bound = this.sockets[message.senderId];
      if (bound && bound !== socket) {
        serverLogger.warning({
          logId: "server:authorizedNetworkAdapter:rejectedJoinForPeerIdBoundToAnotherSocket",
          logValue: `Rejected join for peer id ${message.senderId}: already bound to another socket.`,
          appUsername: appUser.username,
        });
        socket.close(1008);
        return;
      }
      super.receiveMessage(messageBytes, socket);
      return;
    }

    // Drop messages whose peer id is not bound to this socket; matches the base adapter.
    if (this.sockets[message.senderId] !== socket) return;

    const documentId = "documentId" in message ? message.documentId : undefined;
    if (documentId === undefined) {
      super.receiveMessage(messageBytes, socket);
      return;
    }
    if (typeof documentId !== "string" || documentId.length === 0) {
      serverLogger.warning({
        logId: "server:authorizedNetworkAdapter:closedSocketOnInvalidDocumentId",
        logValue: "Closed an automerge socket that sent a message with an invalid documentId.",
        appUsername: appUser.username,
      });
      socket.close();
      return;
    }

    const permission = await this.#permissionFor(socket, documentId, appUser);
    // The socket may have been closed during the lookup, for example because the user was edited.
    if (socket.readyState !== WebSocket.OPEN) return;
    if (!permission?.permissions.view) {
      this.#sendDocUnavailable(documentId, message.senderId);
      serverLogger.warning({
        logId: "server:authorizedNetworkAdapter:refusedDocumentMessageMissingViewPermission",
        logValue: `Refused access to document ${documentId} for peer ${message.senderId}: no view permission for the associated mission, or the document is unknown.`,
        appUsername: appUser.username,
      });
      return;
    }

    if (await this.#documentIsArchived(documentId, permission.missionId)) {
      // The socket may have been closed during the catalog lookup.
      if (socket.readyState !== WebSocket.OPEN) return;
      if (message.type === "sync" || message.type === "request") {
        const decoded = decodeSyncMessage(message.data as Uint8Array);
        if (decoded.changes.length > 0) {
          serverLogger.info({
            logId: "server:authorizedNetworkAdapter:closedSocketSendingChangesToArchivedMission",
            logValue: `Closed socket for peer ${message.senderId} that tried to push ${decoded.changes.length} change(s) to archived document ${documentId}.`,
            appUsername: appUser.username,
            missionId: permission.missionId,
          });
          socket.close(1008, "Mission archived");
          return;
        }
      }
      this.#sendDocUnavailable(documentId, message.senderId);
      serverLogger.info({
        logId: "server:authorizedNetworkAdapter:refusedDocumentMessageForArchivedMission",
        logValue: `Refused access to document ${documentId} for peer ${message.senderId}: the mission is archived.`,
        appUsername: appUser.username,
        missionId: permission.missionId,
      });
      return;
    }

    if (!permission.permissions.edit) {
      if (message.type === "sync" || message.type === "request") {
        const decoded = decodeSyncMessage(message.data as Uint8Array);
        if (decoded.changes.length > 0) {
          serverLogger.warning({
            logId: "server:authorizedNetworkAdapter:closedViewOnlySocketSendingDocumentChanges",
            logValue: `Closed a view-only socket for peer ${message.senderId} that tried to push ${decoded.changes.length} change(s) to document ${documentId}.`,
            appUsername: appUser.username,
          });
          socket.close(1008);
          return;
        }
      }
      if (message.type === "ephemeral") {
        // View-only users may not publish ephemeral messages.
        return;
      }
    }

    super.receiveMessage(messageBytes, socket);
  }

  /** Tells the peer the server will not sync this document. */
  #sendDocUnavailable(documentId: DocumentId, targetId: PeerId): void {
    const senderId = this.peerId;
    if (!senderId) return;
    this.send({ type: "doc-unavailable", documentId, senderId, targetId });
  }

  /**
   * Reads the archive status from the loaded document when there is one, since it changes there
   * first, and otherwise from the catalog. Not cached, so archiving or unarchiving takes effect on
   * the next message without invalidating anything.
   */
  async #documentIsArchived(documentId: DocumentId, missionId: number): Promise<boolean> {
    const handle = globalValues.automergeRepo?.handles[documentId] as
      DocHandle<Mission> | undefined;
    if (handle?.isReady()) return Boolean(handle.doc().archivedAt);
    return missionIsArchivedInCatalog(missionId);
  }

  async #permissionFor(
    socket: WebSocket,
    documentId: DocumentId,
    appUser: AppUser
  ): Promise<Permission | null> {
    let cache = this.#permissionCaches.get(socket);
    if (!cache) {
      cache = new Map();
      this.#permissionCaches.set(socket, cache);
    }
    let cached = cache.get(documentId);
    if (!cached) {
      cached = this.#lookupPermission(documentId, appUser);
      cache.set(documentId, cached);
    }
    return cached;
  }

  async #lookupPermission(documentId: DocumentId, appUser: AppUser): Promise<Permission | null> {
    // A document id that is not in the listing is treated as no permission.
    const listing = await globalValues.orm.em
      .fork()
      .findOne(Doc_Listing_db, { automergeUrl: `automerge:${documentId}` });
    if (!listing) {
      return null;
    }
    return {
      missionId: listing.missionId,
      permissions: {
        view: hasPerms({ missionId: listing.missionId, permission: "view", appUser }),
        edit: hasPerms({ missionId: listing.missionId, permission: "edit", appUser }),
      },
    };
  }
}
