import { NodeWSServerAdapter } from "@automerge/automerge-repo-network-websocket";
import WebSocket, { type WebSocketServer } from "isomorphic-ws";
import type { IncomingMessage, Server as HttpServer } from "http";
import type { Request, Response } from "express";
import { cbor } from "@automerge/automerge-repo/slim";
import type { DocumentId, Message } from "@automerge/automerge-repo/slim";
import { decodeSyncMessage } from "@automerge/automerge/slim";
import { App_User_db, Doc_Listing_db } from "server/database/models/_allModels";
import { appSession } from "server/express/appSession";
import { globalValues } from "server/express/global";
import { emssTokenIsValid, hasPerms } from "utils/permissions";
import { serverLogger } from "utils/logging/serverLogger";

/**
 * Authenticates an Automerge WebSocket upgrade request. The shared `aegis-session` cookie is read
 * from the request; the user row and its permission list are loaded once per connection. Editing
 * or deleting a user closes that user's open connections (see
 * {@link AuthorizedNetworkAdapter.closeSocketsForUsers}), so the client reconnects and the new
 * connection reads the current row. The EMSS master key, supplied
 * in the `emss-token` header, is accepted as a super admin. Returns the snapshot to bind to the
 * connection, or null when the upgrade must be refused.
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
  const masterKey = emssTokenIsValid(request.headers["emss-token"] as string);
  const persistedUser =
    typeof sessionUser?.id === "number"
      ? await globalValues.orm.em.fork().findOne(App_User_db, { id: sessionUser.id })
      : null;
  if (!persistedUser && !masterKey) {
    return null;
  }
  // The master key grants super admin; the persisted row provides the rest. The snapshot is
  // fixed for the lifetime of the connection.
  return {
    id: persistedUser?.id ?? 0,
    username: persistedUser?.username ?? "emss-token",
    isAdmin: persistedUser?.isAdmin ?? true,
    isSuperAdmin: masterKey || (persistedUser?.isSuperAdmin ?? false),
    permissionList: persistedUser?.permissionList ?? [],
  };
};

/**
 * Attaches the HTTP `upgrade` listener for `/api/automergeSocket/` that enforces the server epoch
 * gate (426) and session/EMSS-token authentication (401) before handing the socket to `wss`.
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
      socket.write("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    // Authenticate the connection with the shared `aegis-session` cookie (or the EMSS master
    // key). The user row and its permissions are read once per connection; editing or deleting
    // the user closes the connection so the reconnect reads them again.
    (async () => {
      try {
        const appUser = await authenticateAutomergeUpgrade(request);
        if (socket.destroyed) return;
        if (!appUser) {
          serverLogger.warning({
            logId:
              "server:automergeUpgradeHandler:rejectedAutomergeWebSocketUpgradeMissingSessionOrEmssToken",
            logValue:
              "Rejected automerge upgrade (no persisted user for the session and no valid EMSS token).",
          });
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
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
 * `doc-unavailable`; view-only users may read and sync but cannot push changes (their socket is
 * closed with 1008) and cannot publish ephemeral messages. Editing or deleting a user closes that
 * user's sockets so a revoked permission does not outlive the change.
 */
export class AuthorizedNetworkAdapter extends NodeWSServerAdapter {
  /** The authenticated user for each socket, fixed for the connection's lifetime. */
  #authorizedUsers = new WeakMap<WebSocket, AppUser>();
  /** Per-socket cache of per-document permission lookups; the database is hit at most once per document per socket. */
  #permissionCaches = new WeakMap<WebSocket, Map<string, Promise<Permission["permissions"]>>>();
  /** Per-socket promise queue serializing message processing so messages stay in the order they arrived. */
  #messageQueues = new WeakMap<WebSocket, Promise<void>>();
  /** Open sockets of each persisted user, so editing or deleting the user can close them. */
  #socketsByUserId = new Map<number, Set<WebSocket>>();

  /**
   * Associates an authenticated user with a socket. Called once per connection, before the
   * `connection` event is emitted, so no message can be processed before the user is known.
   */
  authorize(socket: WebSocket, appUser: AppUser): void {
    this.#authorizedUsers.set(socket, appUser);
    // EMSS master key connections have no persisted user (id 0) and are not tracked.
    if (appUser.id <= 0) return;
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
   * Closes every open socket of the given users with 1008. Called after a user is edited or
   * deleted: the permission snapshot and per-document cache of an open socket are not refreshed,
   * so the client must reconnect, and the new upgrade reads the current user row (or is refused
   * with 401 when the user was deleted). Returns the number of sockets closed.
   */
  closeSocketsForUsers(userIds: number[]): number {
    let closedSocketCount = 0;
    for (const userId of userIds) {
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
    if (!permission.view) {
      const senderId = this.peerId;
      if (senderId) {
        this.send({
          type: "doc-unavailable",
          documentId,
          senderId,
          targetId: message.senderId,
        });
      }
      serverLogger.warning({
        logId: "server:authorizedNetworkAdapter:refusedDocumentMessageMissingViewPermission",
        logValue: `Refused access to document ${documentId} for peer ${message.senderId}: no view permission for the associated mission, or the document is unknown.`,
        appUsername: appUser.username,
      });
      return;
    }

    if (!permission.edit) {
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

  async #permissionFor(
    socket: WebSocket,
    documentId: DocumentId,
    appUser: AppUser
  ): Promise<Permission["permissions"]> {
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

  async #lookupPermission(
    documentId: DocumentId,
    appUser: AppUser
  ): Promise<Permission["permissions"]> {
    // A document id that is not in the listing is treated as no permission.
    const listing = await globalValues.orm.em
      .fork()
      .findOne(Doc_Listing_db, { automergeUrl: `automerge:${documentId}` });
    if (!listing) {
      return { view: false, edit: false };
    }
    return {
      view: hasPerms({ missionId: listing.missionId, permission: "view", appUser }),
      edit: hasPerms({ missionId: listing.missionId, permission: "edit", appUser }),
    };
  }
}
