import { serverLogger } from "utils/logging/serverLogger";
import uniq from "lodash/uniq";
import remove from "lodash/remove";
import find from "lodash/find";
import isEqual from "lodash/isEqual";
import { App_User_db } from "server/database/models/_allModels";
import { globalValues } from "./global";
import type { Request } from "express";
import type { DefaultEventsMap, Socket } from "socket.io";
import { missionIsArchivedInCatalog } from "server/automerge/missionCatalog";

/**
 * Socket.IO room for a mission. The prefix keeps a mission room from sharing a name with the
 * inspector room or a socket id room.
 */
const missionRoomName = (missionId: number): string => `mission:${missionId}`;

/** True for a mission id a client may report: a positive integer, or null for no mission. */
const isValidReportedMissionId = (missionId: unknown): missionId is number | null =>
  missionId === null ||
  (typeof missionId === "number" && Number.isSafeInteger(missionId) && missionId > 0);

/**
 * Sockets in the inspector room, keyed by socket id, with the id of the super admin who joined
 * and a function that removes the socket from the room.
 */
const inspectorSockets = new Map<string, { userId: number; leaveInspectorRoom: () => void }>();

/** Monotonic counter bumped on every user revocation so in-flight inspector joins detect concurrent edits. */
let inspectorRevocationGeneration = 0;
/** Latest revocation generation recorded per user id. */
const userInspectorRevocationGeneration = new Map<number, number>();

/**
 * Removes from the inspector room every socket of the given users that is no longer a persisted
 * super admin. Called after users are edited or deleted, because room membership is checked only
 * when a socket joins. Returns the number of sockets removed.
 */
export const removeRevokedUsersFromInspectorRoom = async (userIds: number[]): Promise<number> => {
  if (userIds.length > 0) {
    inspectorRevocationGeneration += 1;
    for (const userId of userIds) {
      userInspectorRevocationGeneration.set(userId, inspectorRevocationGeneration);
    }
  }
  const affectedUserIds = new Set(userIds);
  const em = globalValues.orm.em.fork();
  const superAdminByUserId = new Map<number, boolean>();
  let removedSocketCount = 0;
  for (const [socketId, inspector] of inspectorSockets) {
    if (!affectedUserIds.has(inspector.userId)) continue;
    if (!superAdminByUserId.has(inspector.userId)) {
      const persistedUser = await em.findOne(App_User_db, { id: inspector.userId });
      superAdminByUserId.set(inspector.userId, persistedUser?.isSuperAdmin === true);
    }
    if (superAdminByUserId.get(inspector.userId)) continue;
    // The socket may have left or disconnected during the lookup.
    if (inspectorSockets.get(socketId) !== inspector) continue;
    inspector.leaveInspectorRoom();
    inspectorSockets.delete(socketId);
    removedSocketCount++;
    serverLogger.warning({
      logId: "socket:removeRevokedUsersFromInspectorRoom:removedSocketOfUserNoLongerSuperAdmin",
      logValue: `SocketIO - removed socket ${socketId} of user ${inspector.userId} from the inspector room: the user was deleted or is no longer a super admin`,
    });
  }
  return removedSocketCount;
};

/**
 * Tells every tab in an archived mission's room that the mission was archived, then removes them
 * from the room and clears their tracked mission id.
 */
export function endPresenceForArchivedMission(missionId: number): void {
  const io = globalValues.socketio;
  const room = missionRoomName(missionId);
  io?.to(room).emit("missionArchived", missionId);
  io?.in(room).socketsLeave(room);
  for (const visitor of globalValues.serverSocketStatus.visitorsData) {
    if (visitor.missionId === missionId) {
      visitor.missionId = null;
      visitor.permission = null;
    }
  }
  io?.to("inspector").emit("inspectorUpdate", globalValues.serverSocketStatus);
}

/**
 * Removes a visitor from a mission's room and tells its tab when the catalog lists the mission as
 * archived. Does nothing if the visitor moved to another mission during the lookup.
 */
const leaveRoomIfMissionArchived = async (
  socket: Socket<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, {}>,
  visitorData: VisitorData,
  missionId: number
): Promise<void> => {
  try {
    if (!(await missionIsArchivedInCatalog(missionId))) return;
    if (visitorData.missionId !== missionId) return;
    visitorData.missionId = null;
    visitorData.permission = null;
    socket.leave(missionRoomName(missionId));
    socket.emit("missionArchived", missionId);
    const io = globalValues.socketio;
    io.to(missionRoomName(missionId)).emit("statusFromServer", getStatusFromServer(missionId));
    io.to("inspector").emit("inspectorUpdate", globalValues.serverSocketStatus);
  } catch (error) {
    serverLogger.error(
      {
        logId: "socket:visitorPageChange:failedToCheckWhetherJoinedMissionIsArchived",
        logValue: `SocketIO - could not read the archive status of mission ${missionId} for socket ${socket.id}`,
      },
      error instanceof Error ? error : new Error(String(error))
    );
  }
};

export const setupSocketIO = (): void => {
  const visitorsData: VisitorData[] = globalValues.serverSocketStatus.visitorsData;
  const io = globalValues.socketio;

  // Listen for connection events
  io.on(
    "connection",
    (socket: Socket<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, {}>) => {
      // emit AEGIS app version to client that just connected
      socket.emit("version", globalValues.appVersion);

      // Records the visitor. Mission rooms are joined by visitorPageChange, not here.
      socket.on("visitorJoin", (visitorJoinData: VisitorJoinData) => {
        try {
          // check app version and git commit
          if (!isEqual(visitorJoinData.clientAppVersion, globalValues.appVersion)) {
            serverLogger.warning({
              logId: "socket:visitorJoin:clientAppVersionDoesNotMatchServerAppVersion",
              logValue: `SocketIO - visitorJoin: appVersion mismatch between client and server
          client: ${JSON.stringify(visitorJoinData.clientAppVersion)}
          server: ${JSON.stringify(globalValues.appVersion)}`,
              launchpadUser: visitorJoinData.launchpadUser?.auid,
              appUser: visitorJoinData.appUser?.username,
            });
          }

          // The client sends visitorJoin again when its app user changes, so keep the page and
          // mission this socket already reported. Use the server's authoritative socket.id.
          const existingVisitor = find(visitorsData, { socketId: socket.id });
          const visitorData: VisitorData = {
            socketId: socket.id,
            clientAppVersion: visitorJoinData.clientAppVersion,
            appUser: visitorJoinData.appUser ?? null,
            launchpadUser: visitorJoinData.launchpadUser,
            connectedAt: existingVisitor?.connectedAt ?? visitorJoinData.connectedAt,
            page: existingVisitor?.page ?? null,
            missionId: existingVisitor?.missionId ?? null,
            permission: existingVisitor?.permission ?? null,
          };
          remove(visitorsData, (item) => {
            return item.socketId === socket.id;
          });
          visitorsData.push(visitorData);

          // update the inspector room
          io.to("inspector").emit("inspectorUpdate", globalValues.serverSocketStatus);
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket:visitorJoin:unhandledErrorWhileProcessingVisitorJoin",
              logValue: `SocketIO - visitorJoin: payload ${JSON.stringify(visitorJoinData)}`,
              launchpadUser: visitorJoinData?.launchpadUser?.auid,
              appUser: visitorJoinData?.appUser?.username,
            },
            error instanceof Error ? error : new Error(String(error))
          );
        }
      });

      // Records which page the visitor is on and moves the socket into that page's mission room
      socket.on("visitorPageChange", (visitorPageData: VisitorPageData) => {
        try {
          const visitorData = find(visitorsData, { socketId: socket.id });
          if (!visitorData) {
            serverLogger.warning({
              logId: "socket:visitorPageChange:rejectedPageChangeBeforeVisitorJoin",
              logValue: "SocketIO - visitorPageChange received before visitorJoin",
            });
            return;
          }

          // A missing missionId in a malformed payload counts as no mission
          const reportedMissionId = visitorPageData.missionId ?? null;
          if (!isValidReportedMissionId(reportedMissionId)) {
            serverLogger.warning({
              logId: "socket:visitorPageChange:rejectedPageChangeWithInvalidMissionId",
              logValue: `SocketIO - visitorPageChange rejected invalid missionId ${JSON.stringify(reportedMissionId)} for socket ${socket.id}`,
            });
            return;
          }

          const previousMissionId = visitorData.missionId;
          visitorData.page = visitorPageData.page;
          visitorData.missionId = reportedMissionId;
          visitorData.permission = visitorPageData.permission;

          // a socket is in at most one mission room
          if (previousMissionId !== null && previousMissionId !== visitorData.missionId) {
            socket.leave(missionRoomName(previousMissionId));
            io.to(missionRoomName(previousMissionId)).emit(
              "statusFromServer",
              getStatusFromServer(previousMissionId)
            );
          }
          if (visitorData.missionId !== null) {
            socket.join(missionRoomName(visitorData.missionId));
            // emit new status to all clients in this room including this client
            io.to(missionRoomName(visitorData.missionId)).emit(
              "statusFromServer",
              getStatusFromServer(visitorData.missionId)
            );
            // Checked after joining: an archive that finishes first is in the catalog, and one that
            // finishes later finds this socket in the room. Also tells a tab that missed the archive.
            leaveRoomIfMissionArchived(socket, visitorData, visitorData.missionId);
          }

          // update the inspector room
          io.to("inspector").emit("inspectorUpdate", globalValues.serverSocketStatus);
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket:visitorPageChange:unhandledErrorWhileProcessingPageChange",
              logValue: `SocketIO - visitorPageChange: payload ${JSON.stringify(visitorPageData)}`,
            },
            error instanceof Error ? error : new Error(String(error))
          );
        }
      });

      // Bumped on every inspectorJoin, inspectorLeave, and disconnect so a leave that arrives while
      // an earlier join's database lookup is in flight cannot be undone when the lookup resolves.
      let inspectorGeneration = 0;

      // Answers the optional acknowledgement with whether the socket joined the inspector room
      socket.on("inspectorJoin", async (acknowledge?: unknown) => {
        const joinGeneration = ++inspectorGeneration;
        const revocationGenerationBeforeLookup = inspectorRevocationGeneration;
        const reply = (authorized: boolean) => {
          if (typeof acknowledge === "function") acknowledge(authorized);
        };
        try {
          // Verify the session against the persisted user row so a deleted or demoted super
          // admin cannot join the inspector room with an old cookie (VDP-3656).
          const sessionUser = (socket.request as Request).session?.appUser;
          const persistedUser =
            typeof sessionUser?.id === "number"
              ? await globalValues.orm.em.fork().findOne(App_User_db, { id: sessionUser.id })
              : null;
          if (!persistedUser?.isSuperAdmin) {
            serverLogger.warning({
              logId: "socket:inspectorJoin:rejectedSocketWithoutSuperAdminSession",
              logValue: `SocketIO - inspectorJoin rejected for socket ${socket.id}`,
              appUser: sessionUser?.username,
            });
            reply(false);
            return;
          }
          if (
            !socket.connected ||
            joinGeneration !== inspectorGeneration ||
            (userInspectorRevocationGeneration.get(persistedUser.id) ?? 0) >
              revocationGenerationBeforeLookup
          ) {
            reply(false);
            return;
          }
          socket.join("inspector"); // join an inspector room
          inspectorSockets.set(socket.id, {
            userId: persistedUser.id,
            leaveInspectorRoom: () => socket.leave("inspector"),
          });
          reply(true);

          // using io.to will emit to all clients in the inspector room, including this client
          io.to("inspector").emit("inspectorUpdate", globalValues.serverSocketStatus);
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket:inspectorJoin:unhandledErrorWhileCheckingInspectorSession",
              logValue: `SocketIO - inspectorJoin for socket ${socket.id}`,
            },
            error instanceof Error ? error : new Error(String(error))
          );
          reply(false);
        }
      });

      socket.on("inspectorLeave", () => {
        inspectorGeneration += 1;
        socket.leave("inspector");
        inspectorSockets.delete(socket.id);
      });

      socket.on("disconnect", () => {
        inspectorGeneration += 1;
        inspectorSockets.delete(socket.id);
        try {
          // remove this socket if it's a regular visitor
          const visitorBeingRemoved = find(visitorsData, {
            socketId: socket.id,
          });
          if (visitorBeingRemoved) {
            remove(visitorsData, (item) => {
              return item.socketId === visitorBeingRemoved.socketId;
            });

            // emit updated visitor count to all clients in this room
            if (visitorBeingRemoved.missionId !== null) {
              const statusFromServer = getStatusFromServer(visitorBeingRemoved.missionId);
              socket
                .to(missionRoomName(visitorBeingRemoved.missionId))
                .emit("statusFromServer", statusFromServer);
            }
          }

          // update the inspector room
          io.to("inspector").emit("inspectorUpdate", globalValues.serverSocketStatus);
        } catch (error) {
          serverLogger.error(
            {
              logId: "socket:disconnect:unhandledErrorWhileRemovingDisconnectedVisitor",
              logValue: "SocketIO - disconnect",
            },
            error instanceof Error ? error : new Error(String(error))
          );
        }
      });

      // send server status to all clients in every room every 10 seconds
      if (!globalValues.socketInterval) {
        globalValues.socketInterval = setInterval(() => {
          // Visitor data comes from clients unvalidated, so an error here is logged rather than
          // thrown, since an exception in a timer callback would crash the server
          try {
            // get unique missionIds to find all the rooms
            const missionIds = uniq(
              visitorsData.map((item) => item.missionId).filter((missionId) => missionId != null)
            );
            for (const missionId of missionIds) {
              const statusFromServer = getStatusFromServer(missionId);
              io.to(missionRoomName(missionId)).emit("statusFromServer", statusFromServer);
            }
          } catch (error) {
            serverLogger.error(
              {
                logId: "socket:statusFromServerInterval:unhandledErrorWhileSendingVisitorCounts",
                logValue: "SocketIO - statusFromServer interval",
              },
              error instanceof Error ? error : new Error(String(error))
            );
          }
        }, 10000);
      }
    }
  );
};

/** build the heartbeat message sent every 10 seconds to clients */
const getStatusFromServer = (missionId: number): StatusFromServer => {
  let editorCounts = 0;
  let viewerCounts = 0;
  const visitorsData = globalValues.serverSocketStatus.visitorsData;
  for (const visitorData of visitorsData) {
    if (visitorData.permission === "editor" && visitorData.missionId === missionId) {
      editorCounts++;
    }
    if (visitorData.permission === "viewer" && visitorData.missionId === missionId) {
      viewerCounts++;
    }
  }
  const serverStatus: StatusFromServer = {
    visitorCounts: {
      editors: editorCounts,
      viewers: viewerCounts,
    },
    timestamp: Date.now(),
    serverVersion: globalValues.appVersion,
  };
  return serverStatus;
};
