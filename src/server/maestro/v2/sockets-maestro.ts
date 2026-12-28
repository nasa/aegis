/**
 * /maestro/v2 namespace — Maegistro v2 API client connections
 *
 * Mounted on the /api/socket Socket.IO server. Auth is enforced once at
 * connection time via namespace middleware. All handlers in this file can
 * assume the socket is EMSS-authenticated.
 */
import { serverLogger } from "utils/logging/serverLogger";
import remove from "lodash/remove";
import type { DefaultEventsMap, DisconnectReason, Server, Socket } from "socket.io";
import { RequestContext } from "@mikro-orm/postgresql";
import { globalValues } from "../../express/global";
import {
  addMaestroDocListenerForMission,
  buildDebugInfo,
  cleanupMaestro,
  getExecuteUuids,
  removeEvaFromSubscriptions,
} from "server/maestro/v2/sockets-maestro-emitters";
import { opUpdateMdau } from "server/maestro/v2/operations/op-mdau";
import { mdauDataValidator } from "server/maestro/v2/mdauValidator";
import { mdauSchemaValidator } from "utils/validateSchemaServer";
import { emssTokenIsValid } from "utils/permissions";
import { buildAegisSliceForMaestro } from "server/maestro/v2/buildAegisSlice";
import type {
  MaestroClientToServerEvents,
  MaestroServerToClientEvents,
  MaestroVisitor,
} from "./types/socketioMaestro";
import type { MDAU } from "./types/mdau";
import { missionIsArchivedInCatalog } from "server/automerge/missionCatalog";

/**
 * Disconnects that were requested by the client or the server. Every other reason
 * (ping timeout, transport close/error, etc.) means the connection was lost.
 */
const MAESTRO_EXPECTED_DISCONNECT_REASONS = new Set<DisconnectReason>([
  "client namespace disconnect",
  "server namespace disconnect",
  "server shutting down",
]);

/**
 * Resolves the Maestro visitor `name` for a socket
 * A socket only has a name once it has sent `missionJoin`.
 * When `missionId` is known the lookup is limited to that mission's visitor
 * list; otherwise every mission is searched for the socket id.
 */
const getMaestroName = (socketId: string, missionId?: number): string => {
  const { visitorData } = globalValues.maestroV2;
  const missionIds = missionId != null ? [missionId] : Object.keys(visitorData);
  for (const id of missionIds) {
    const name = visitorData[id]?.find((visitor) => visitor.socketId === socketId)?.name;
    if (name) return name;
  }
  return "unknown";
};

export const setupMaestroNamespace = (
  io: Server<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, {}>
): void => {
  // Cast to Maestro-specific types — io.of() inherits the server's generic types by default,
  // but the /maestro/v2 namespace has its own distinct event interfaces.
  const maestroNamespace = io.of("/maestro/v2") as unknown as Namespace<
    MaestroClientToServerEvents,
    MaestroServerToClientEvents,
    DefaultEventsMap,
    {}
  >;
  globalValues.maestroV2.socketio = maestroNamespace;

  // ── Auth middleware ───────────────────────────────────────────────────────
  // Runs once per connection attempt. Rejects the socket before any events
  // fire if the EMSS token is missing or invalid.
  maestroNamespace.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!emssTokenIsValid(token)) {
      serverLogger.warning({
        logId: "socket-maestro-v2:authMiddleware:rejectedConnectionInvalidEmssToken",
        logValue: "Maestro v2 namespace: rejected connection, invalid emssToken",
      });
      next(new Error("Unauthorized"));
      return;
    }
    next();
  });

  // ── Connection handler ────────────────────────────────────────────────────
  maestroNamespace.on(
    "connection",
    (
      socket: Socket<MaestroClientToServerEvents, MaestroServerToClientEvents, DefaultEventsMap, {}>
    ) => {
      // `socket.recovered` is true only when Socket.IO connection state recovery restored a
      // previous session. Without recovery, a client reconnect arrives as a new socket id.
      serverLogger.info({
        logId: "socket-maestro-v2:connection:maestroClientConnectedOrReconnected",
        logValue: socket.recovered
          ? "Maestro client reconnected and its previous session was recovered"
          : "Maestro client connected with a new session",
        socketId: socket.id,
        connectionStateRecovered: socket.recovered,
        remoteAddress: socket.handshake.address,
        userAgent: socket.handshake.headers["user-agent"],
      });

      socket.on(
        "missionJoin",
        async (missionId: number, maestroVisitor: MaestroVisitor, callback) => {
          if (!missionId || isNaN(missionId)) {
            serverLogger.warning({
              logId: "socket-maestro-v2:missionJoin:rejectedInvalidMissionId",
              maestroName: maestroVisitor?.name || "unknown",
              logValue: `missionJoin - invalid missionId ${missionId}`,
            });
            callback?.({ status: "error", message: `Invalid missionId ${missionId}` });
            return;
          }

          const roomName = getMaestroSocketRoomName(missionId);
          socket.join(roomName);

          // Add this maestro visitor to the server's global under the mission room
          if (!globalValues.maestroV2.visitorData[missionId]) {
            globalValues.maestroV2.visitorData[missionId] = [];
          }
          const maestroVisitors = globalValues.maestroV2.visitorData[missionId];
          // Set this visitor's information on the server's global
          // Remove this socket from tracking list if it exists and push the new one
          remove(maestroVisitors, (item) => {
            return item.socketId === socket.id;
          });
          maestroVisitor.socketId = socket.id;
          maestroVisitors.push(maestroVisitor);

          // Checked after joining the room: an archive or unarchive that finishes first is in the
          // catalog, and one that finishes later finds this visitor in the room.
          let isArchived: boolean;
          try {
            isArchived = await missionIsArchivedInCatalog(missionId);
          } catch (error) {
            serverLogger.error(
              {
                logId: "socket-maestro-v2:missionJoin:failedToReadMissionArchiveStatusFromCatalog",
                logValue: `missionJoin - could not read the archive status of mission ${missionId}`,
              },
              error instanceof Error ? error : new Error(String(error))
            );
            callback?.({
              status: "error",
              message: `Could not check whether mission ${missionId} is archived`,
            });
            socket.disconnect();
            return;
          }
          const isStillJoined = (): boolean =>
            globalValues.maestroV2.visitorData[missionId]?.some((v) => v.socketId === socket.id) ??
            false;
          // The socket may have disconnected or left the room during the lookup.
          if (!isStillJoined()) return;

          // The visitor stays in the room of an archived mission without loading its document, and
          // unarchiving attaches the listener.
          if (isArchived) {
            globalValues.socketio
              .to("inspector")
              .emit("inspectorUpdate", globalValues.serverSocketStatus);
            socket.emit("missionArchived", missionId);
            callback?.({
              status: "success",
              message: `Joined mission ${missionId}. The mission is archived, so no data is sent until it is unarchived.`,
            });
            return;
          }

          // Attach automerge listener for this mission if not already attached
          // The listener will be removed when the last maestro visitor for this mission disconnects
          await addMaestroDocListenerForMission(missionId);
          if (!isStillJoined()) return;

          // Update the inspector room on the default namespace
          globalValues.socketio
            .to("inspector")
            .emit("inspectorUpdate", globalValues.serverSocketStatus);

          callback?.({ status: "success", message: `Joined mission ${missionId}` });
        }
      );

      socket.on("missionLeave", (missionId: number) => {
        if (!missionId || isNaN(missionId)) {
          serverLogger.warning({
            logId: "socket-maestro-v2:missionLeave:rejectedInvalidMissionId",
            logValue: `missionLeave - invalid missionId ${missionId}`,
          });
          return;
        }

        const roomName = getMaestroSocketRoomName(missionId);
        socket.leave(roomName);

        const visitors = globalValues.maestroV2.visitorData[missionId];
        if (visitors) {
          // Remove this maestro visitor from the server's global under the mission room
          const removed = remove(visitors, (item) => item.socketId === socket.id);
          // If we removed the last visitor and the room is now empty, delete the key and cleanup
          if (removed.length > 0 && visitors.length === 0) {
            delete globalValues.maestroV2.visitorData[missionId];
            cleanupMaestro(missionId);
          }
        }

        // Update the inspector room on the default namespace
        globalValues.socketio
          .to("inspector")
          .emit("inspectorUpdate", globalValues.serverSocketStatus);
      });

      socket.on("subscribeToEva", async (missionId: number, evaUuid: string, callback) => {
        if (!missionId || isNaN(missionId)) {
          serverLogger.warning({
            logId: "socket-maestro-v2:subscribeToEva:rejectedInvalidMissionId",
            logValue: `subscribeToEva - invalid missionId ${missionId}`,
          });
          return;
        }

        // Validate evaUuid exists
        const docHandle = globalValues.maestroV2.docHandles.get(missionId);
        if (!docHandle) {
          callback?.({ status: "error", message: "Document handle not found for missionId" });
          return;
        }
        const mission = docHandle.doc();
        if (!mission.evas[evaUuid]) {
          callback?.({ status: "error", message: "Eva not found in mission" });
          serverLogger.warning({
            logId: "socket-maestro-v2:subscribeToEva:evaNotFoundInMission",
            maestroName: getMaestroName(socket.id, missionId),
            logValue: `subscribeToEva - Eva ${evaUuid} not found in missionId ${missionId}`,
          });
          return;
        }

        // Subscribe to the EVA. If it's already there, do nothing and respond success
        const subscriptions = globalValues.maestroV2.evaSubscriptions.get(missionId) ?? [];
        if (!subscriptions.includes(evaUuid)) {
          subscriptions.push(evaUuid);
          globalValues.maestroV2.evaSubscriptions.set(missionId, subscriptions);
        }
        callback?.({ status: "success" });
      });

      socket.on("unsubscribeToEva", (missionId: number, evaUuid: string) => {
        if (!missionId || isNaN(missionId)) {
          serverLogger.warning({
            logId: "socket-maestro-v2:unsubscribeToEva:rejectedInvalidMissionId",
            logValue: `unsubscribeToEva - invalid missionId ${missionId}`,
          });
          return;
        }
        removeEvaFromSubscriptions(missionId, [evaUuid]);
      });

      socket.on("getEverything", async (missionId: number, callback) => {
        if (!missionId || isNaN(missionId)) {
          serverLogger.warning({
            logId: "socket-maestro-v2:getEverything:rejectedInvalidMissionId",
            logValue: `getEverything - invalid missionId ${missionId}`,
          });
          callback({ status: "error", message: "Invalid mission ID" });
          return;
        }
        try {
          if (await missionIsArchivedInCatalog(missionId)) {
            callback({ status: "error", message: "Mission is archived" });
            return;
          }
          const data = await RequestContext.create(globalValues.orm.em, () =>
            buildAegisSliceForMaestro(missionId)
          );
          callback({ status: "success", message: "Everything retrieved", data });
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket-maestro-v2:getEverything:failedToBuildAegisSliceForMission",
              maestroName: getMaestroName(socket.id, missionId),
              logValue: "SocketIO - getEverything",
            },
            error instanceof Error ? error : new Error(String(error))
          );
          callback({ status: "error", message: `Error getting everything ${error}` });
        }
      });

      socket.on("sendMDAU", (missionId: number, mdau: MDAU.MaestroDataAegisUses, callback?) => {
        if (!missionId || isNaN(missionId)) {
          serverLogger.warning({
            logId: "socket-maestro-v2:sendMDAU:rejectedInvalidMissionId",
            maestroName: getMaestroName(socket.id),
            logValue: `sendMDAU - invalid missionId ${missionId}`,
          });
          callback?.({ status: "error", message: `Invalid missionId ${missionId}` });
          return;
        }
        try {
          if (!mdau) {
            callback?.({ status: "error", message: "Missing MDAU payload" });
            return;
          }

          // Validate the incoming MDAU payload against the generated schema.
          // Reject the whole payload if it fails so we never write malformed
          // data into the Automerge doc.
          if (!mdauSchemaValidator(mdau)) {
            const validationError = JSON.stringify(mdauSchemaValidator.errors);
            serverLogger.error(
              {
                logId: "socket-maestro-v2:sendMDAU:rejectedPayloadFailedSchemaValidation",
                maestroName: getMaestroName(socket.id, missionId),
                logValue: `sendMDAU - invalid schema on schema on MDAU payload for mission ${missionId}`,
              },
              new Error(validationError)
            );
            callback?.({
              status: "error",
              message: `Invalid MDAU payload: ${validationError}`,
            });
            return;
          }

          // Use the already-cached doc handle for this mission.
          const docHandle = globalValues.maestroV2.docHandles.get(missionId);
          if (!docHandle) {
            serverLogger.warning({
              logId: "socket-maestro-v2:sendMDAU:noCachedDocHandleForMission",
              maestroName: getMaestroName(socket.id, missionId),
              logValue: `sendMDAU - no doc handle available for mission ${missionId}`,
            });
            callback?.({
              status: "error",
              message: `No doc handle available for mission ${missionId}`,
            });
            return;
          }

          // Validate the payload's contents. Reject the whole payload on failure
          const dataErrors = mdauDataValidator(docHandle.doc(), mdau);
          if (dataErrors.length > 0) {
            const validationError = JSON.stringify(dataErrors);
            serverLogger.error(
              {
                logId: "socket-maestro-v2:sendMDAU:rejectedPayloadFailedDataValidation",
                logValue: `sendMDAU - invalid data on MDAU payload for mission ${missionId}`,
              },
              new Error(validationError)
            );
            callback?.({
              status: "error",
              message: `Invalid MDAU payload: ${validationError}`,
            });
            return;
          }

          // Update the doc from the full MDAU payload (stations, traverses,
          // evas, actions, rexes) in a single atomic Automerge change.
          // Only data for subscribed EVAs is applied.
          opUpdateMdau(docHandle, missionId, mdau);
          callback?.({ status: "success" });
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket-maestro-v2:sendMDAU:unhandledErrorWhileProcessingPayload",
              maestroName: getMaestroName(socket.id, missionId),
              logValue: "SocketIO - sendMDAU",
            },
            error instanceof Error ? error : new Error(String(error))
          );
          callback?.({ status: "error", message: `Error processing MDAU: ${error}` });
        }
      });

      socket.on("getExecuteUuids", (missionId: number, rexUuid: string, callback) => {
        if (!missionId || isNaN(missionId)) {
          serverLogger.warning({
            logId: "socket-maestro-v2:getExecuteUuids:rejectedInvalidMissionId",
            logValue: `getExecuteUuids - invalid missionId ${missionId}`,
          });
          return;
        }

        try {
          const executeUuidMap = getExecuteUuids(missionId, rexUuid);
          callback?.({ status: "success", executeUuidMap });
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket-maestro-v2:getExecuteUuids:failedToBuildExecuteUuidMap",
              logValue: "SocketIO - getExecuteUuids",
            },
            error instanceof Error ? error : new Error(String(error))
          );
          callback?.({ status: "error", message: `Error processing getExecuteUuids: ${error}` });
        }
      });

      // Summary of Maestro v2 information for the admin inspector
      socket.on("getDebugInfo", (callback) => {
        callback(buildDebugInfo());
      });

      socket.on("disconnect", (reason, description) => {
        // Read the name before the visitor entries are removed below
        const maestroName = getMaestroName(socket.id);
        const joinedMissionIds: number[] = [];

        // Remove this socket from any maestro mission rooms they happened to be in
        for (const missionId in globalValues.maestroV2.visitorData) {
          const visitors = globalValues.maestroV2.visitorData[missionId];
          const removed = remove(visitors, (item) => item.socketId === socket.id);
          if (removed.length > 0) joinedMissionIds.push(+missionId);
          // If we removed the last visitor and the room is now empty, delete the key and cleanup
          if (removed.length > 0 && visitors.length === 0) {
            delete globalValues.maestroV2.visitorData[missionId];
            if (missionId != null) cleanupMaestro(+missionId);
          }
        }

        const disconnectLogFields = {
          socketId: socket.id,
          maestroName,
          joinedMissionIds,
          disconnectReason: reason,
          // Transport errors pass an Error; other reasons may pass a plain object or nothing
          disconnectDescription:
            description instanceof Error
              ? description.message
              : description != null
                ? JSON.stringify(description)
                : undefined,
        };
        if (MAESTRO_EXPECTED_DISCONNECT_REASONS.has(reason)) {
          serverLogger.info({
            logId: "socket-maestro-v2:disconnect:maestroClientDisconnectedIntentionally",
            logValue: `Maestro client disconnected (${reason})`,
            ...disconnectLogFields,
          });
        } else {
          serverLogger.warning({
            logId: "socket-maestro-v2:disconnect:maestroClientConnectionLostUnexpectedly",
            logValue: `Maestro client connection lost (${reason})`,
            ...disconnectLogFields,
          });
        }

        // Update the inspector room on the default namespace
        globalValues.socketio
          .to("inspector")
          .emit("inspectorUpdate", globalValues.serverSocketStatus);
      });
    }
  );
};

/**
 * One liner function to unify where the room name string is built for maestro namespace
 * This is for consistency and to avoid hardcoding the room name string in multiple places
 * @param missionId
 * @returns
 */
export const getMaestroSocketRoomName = (missionId: number): string => {
  return `maestro${missionId}`;
};
export const getMissionIdFromSocketRoomName = (roomName: string): number | null => {
  const match = roomName.match(/^maestro(\d+)$/);
  if (match) {
    return parseInt(match[1]);
  }
  return null;
};
