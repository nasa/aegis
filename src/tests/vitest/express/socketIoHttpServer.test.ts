// @vitest-environment node
import type { AddressInfo } from "net";
import type { RequestListener } from "http";
import express, { type Request } from "express";
import supertest from "supertest";
import { io } from "socket.io-client";
import { appSession } from "server/express/appSession";
import { globalValues } from "server/express/global";
import { setupSocketIO } from "server/express/sockets";
import { createHttpServerWithSocketIo } from "server/express/httpServer";
import { serverLogger } from "utils/logging/serverLogger";

/**
 * Errors thrown synchronously by the Express app, and every url it was asked to handle. Without
 * the try/catch, a throw here is an uncaught exception that exits the API process.
 */
let expressErrors: unknown[];
let expressRequestUrls: string[];
let baseUrl: string;
let socketServer: GlobalValues["socketio"];
let closeServer: () => Promise<void>;

beforeAll(async () => {
  // A bare Express app still sets X-Powered-By, which is what threw on the already-sent response.
  const app = express();
  app.get("/health", (req, res) => {
    res.json({ status: "ok" });
  });

  const recordingExpressHandler: RequestListener = (request, response) => {
    expressRequestUrls.push(request.url);
    try {
      app(request, response);
    } catch (error) {
      expressErrors.push(error);
    }
  };
  const { server, socketio } = createHttpServerWithSocketIo(recordingExpressHandler);
  socketServer = socketio;
  globalValues.socketio = socketio;
  setupSocketIO();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise<void>((resolve) => socketio.close(() => resolve()));
});

let persistedUsers: Record<number, { id: number; username: string; isSuperAdmin: boolean }>;

beforeEach(() => {
  expressErrors = [];
  expressRequestUrls = [];
  persistedUsers = {
    1: { id: 1, username: "root", isSuperAdmin: true },
    2: { id: 2, username: "editor", isSuperAdmin: false },
    3: { id: 3, username: "admin", isSuperAdmin: false },
  };
  globalValues.orm = {
    em: {
      fork: () => ({
        findOne: async (_model: unknown, where: { id?: number }) => {
          const row = where.id !== undefined ? persistedUsers[where.id] : undefined;
          return row ? { ...row } : null;
        },
      }),
    },
  } as unknown as GlobalValues["orm"];
});

afterEach(() => {
  globalValues.serverSocketStatus.visitorsData.length = 0;
});

afterAll(async () => {
  await closeServer();
  clearInterval(globalValues.socketInterval);
  globalValues.socketInterval = null;
  globalValues.socketio = null;
});

describe("http server with Socket.IO on /api/socket", () => {
  // Reproduces the prod/gold crash of 2026-11-24, triggered by this exact curl request.
  test("a plain HTTP polling request to /api/socket is answered by Socket.IO only and does not throw in Express", async () => {
    const response = await fetch(`${baseUrl}/api/socket/?EIO=4&transport=polling`);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: 0, message: "Transport unknown" });
    expect(expressErrors).toEqual([]);
    expect(expressRequestUrls).toEqual([]);
  });

  test("the server keeps serving Express routes after a polling request to /api/socket", async () => {
    await fetch(`${baseUrl}/api/socket/?EIO=4&transport=polling`);
    const response = await fetch(`${baseUrl}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(expressRequestUrls).toEqual(["/health"]);
    expect(expressErrors).toEqual([]);
  });
});

/** Signed `aegis-session` cookies issued by the API's own session middleware. */
const signedSessionCookies = async (appUser: Partial<AppUser> | null): Promise<string> => {
  const issuer = express();
  issuer.use(appSession);
  issuer.get("/", (req: Request, res) => {
    req.session.appUser = appUser as AppUser;
    res.sendStatus(200);
  });
  const response = await supertest(issuer).get("/").expect(200);
  const setCookies = response.headers["set-cookie"] as unknown as string[];
  return setCookies.map((cookie) => cookie.split(";")[0]).join("; ");
};

/** An unsigned `aegis-session` value claiming a super-admin user. */
const forgedSuperAdminSession = Buffer.from(
  JSON.stringify({ appUser: { id: 1, username: "x", isSuperAdmin: true } })
).toString("base64");

type TestClient = ReturnType<typeof io>;

/** Connects a client to the default namespace and records every inspectorUpdate it receives. */
const connectClient = async (
  cookies?: string
): Promise<{ client: TestClient; inspectorUpdates: ServerSocketStatus[] }> => {
  const client = io(baseUrl, {
    path: "/api/socket",
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
    extraHeaders: cookies ? { Cookie: cookies } : undefined,
  });
  const inspectorUpdates: ServerSocketStatus[] = [];
  client.on("inspectorUpdate", (status: ServerSocketStatus) => inspectorUpdates.push(status));
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
  return { client, inspectorUpdates };
};

const disconnectClient = async (client: TestClient): Promise<void> => {
  if (!client.connected) return;
  const serverSocketId = client.id;
  client.disconnect();
  // Wait for the server to process the disconnect so later tests start without this visitor
  await vi.waitFor(() => expect(socketServer.of("/").sockets.has(serverSocketId)).toBe(false));
};

const isInInspectorRoom = (client: TestClient): boolean =>
  socketServer.of("/").adapter.rooms.get("inspector")?.has(client.id) ?? false;

/**
 * Emits inspectorJoin and resolves with the server's answer. The server handles a socket's events
 * in order, so earlier events have been processed when this resolves.
 */
const inspectorJoin = (client: TestClient): Promise<boolean> =>
  client.timeout(5000).emitWithAck("inspectorJoin") as Promise<boolean>;

/** Connects, emits inspectorJoin, and returns the answer and the inspectorUpdates received. */
const inspectorJoinResult = async (
  cookies?: string
): Promise<{
  authorized: boolean;
  inspectorUpdates: ServerSocketStatus[];
  joinedRoom: boolean;
}> => {
  const { client, inspectorUpdates } = await connectClient(cookies);
  try {
    const authorized = await inspectorJoin(client);
    // The update is emitted to the room right after the acknowledgement
    if (authorized) await vi.waitFor(() => expect(inspectorUpdates).toHaveLength(1));
    return { authorized, inspectorUpdates, joinedRoom: isInInspectorRoom(client) };
  } finally {
    await disconnectClient(client);
  }
};

const rejected = {
  authorized: false,
  inspectorUpdates: [] as ServerSocketStatus[],
  joinedRoom: false,
};

// VDP-3656: inspectorJoin exposed the super-admin-only visitor list to any socket.
describe("inspectorJoin over a real Socket.IO connection", () => {
  test("a socket without a session cookie receives no visitor list", async () => {
    expect(await inspectorJoinResult()).toEqual(rejected);
  });

  test("a socket with a forged unsigned session cookie receives no visitor list", async () => {
    expect(await inspectorJoinResult(`aegis-session=${forgedSuperAdminSession}`)).toEqual(rejected);
  });

  // An invalid signature made cookie-session write a header to Engine.IO's finished upgrade
  // response, which threw an uncaught TypeError that exited the API process.
  test.each([
    ["a forged super-admin payload", forgedSuperAdminSession],
    ["an empty payload", "e30="],
  ])(
    "a socket with %s and an invalid signature is rejected and the server keeps running",
    async (_, sessionValue) => {
      const loggedErrors = vi.spyOn(serverLogger, "error");
      expect(
        await inspectorJoinResult(`aegis-session=${sessionValue}; aegis-session.sig=invalid`)
      ).toEqual(rejected);

      const response = await fetch(`${baseUrl}/health`);
      expect(response.status).toBe(200);
      expect(expressErrors).toEqual([]);
      expect(loggedErrors).not.toHaveBeenCalled();
      loggedErrors.mockRestore();
    }
  );

  test("a socket with a non-super-admin session receives no visitor list", async () => {
    const cookies = await signedSessionCookies({ id: 2, username: "editor", isSuperAdmin: false });
    expect(await inspectorJoinResult(cookies)).toEqual(rejected);
  });

  test("a socket with an admin session that is not a super admin receives no visitor list", async () => {
    const cookies = await signedSessionCookies({ id: 3, username: "admin", isAdmin: true });
    expect(await inspectorJoinResult(cookies)).toEqual(rejected);
  });

  test("a socket with a signed session cleared by logout receives no visitor list", async () => {
    const cookies = await signedSessionCookies(null);
    expect(await inspectorJoinResult(cookies)).toEqual(rejected);
  });

  test("a socket with a deleted or demoted super-admin session receives no visitor list", async () => {
    const deletedCookies = await signedSessionCookies({
      id: 999,
      username: "deleted-root",
      isSuperAdmin: true,
    });
    expect(await inspectorJoinResult(deletedCookies)).toEqual(rejected);

    const demotedCookies = await signedSessionCookies({
      id: 2,
      username: "editor",
      isSuperAdmin: true,
    });
    expect(await inspectorJoinResult(demotedCookies)).toEqual(rejected);
  });

  test("a socket with a super-admin session receives the visitor list", async () => {
    const cookies = await signedSessionCookies({ id: 1, username: "root", isSuperAdmin: true });
    expect(await inspectorJoinResult(cookies)).toEqual({
      authorized: true,
      inspectorUpdates: [{ visitorsData: [] }],
      joinedRoom: true,
    });
  });

  test("a socket without a session that reconnects as a super admin receives the visitor list", async () => {
    // Login reconnects the shared socket so the handshake carries the new cookie
    expect(await inspectorJoinResult()).toEqual(rejected);
    const cookies = await signedSessionCookies({ id: 1, username: "root", isSuperAdmin: true });
    expect((await inspectorJoinResult(cookies)).authorized).toBe(true);
  });
});

// A mission id was used as the room name unvalidated, so "inspector" joined the inspector room.
describe("visitorPageChange mission rooms over a real Socket.IO connection", () => {
  test.each([
    ["the inspector room name", "inspector"],
    ["an array that converts to the inspector room name", ["inspector"]],
    ["another socket's id", "SOCKET_ID"],
    ["a non-integer number", 1.5],
  ])(
    "a missionId of %s is rejected without joining a room or receiving visitors",
    async (_, missionId) => {
      const other = await connectClient();
      const { client, inspectorUpdates } = await connectClient();
      try {
        const reportedMissionId = missionId === "SOCKET_ID" ? other.client.id : missionId;
        client.emit("visitorJoin", {} as VisitorJoinData);
        client.emit("visitorPageChange", {
          page: "mission",
          missionId: reportedMissionId,
          permission: null,
        } as unknown as VisitorPageData);
        expect(await inspectorJoin(client)).toBe(false);

        expect(inspectorUpdates).toEqual([]);
        expect([...socketServer.of("/").sockets.get(client.id).rooms]).toEqual([client.id]);
        expect(globalValues.serverSocketStatus.visitorsData).toEqual([
          expect.objectContaining({ socketId: client.id, page: null, missionId: null }),
        ]);
      } finally {
        await disconnectClient(client);
        await disconnectClient(other.client);
      }
    }
  );

  test("a valid missionId joins that mission's room", async () => {
    const { client } = await connectClient();
    try {
      client.emit("visitorJoin", {} as VisitorJoinData);
      client.emit("visitorPageChange", { page: "mission", missionId: 4, permission: "viewer" });
      await inspectorJoin(client);

      expect([...socketServer.of("/").sockets.get(client.id).rooms]).toEqual([
        client.id,
        "mission:4",
      ]);
    } finally {
      await disconnectClient(client);
    }
  });
});
