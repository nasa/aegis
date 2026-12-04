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

/**
 * Errors thrown synchronously by the Express app, and every url it was asked to handle. Without
 * the try/catch, a throw here is an uncaught exception that exits the API process.
 */
let expressErrors: unknown[];
let expressRequestUrls: string[];
let baseUrl: string;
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
  globalValues.socketio = socketio;
  setupSocketIO();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise<void>((resolve) => socketio.close(() => resolve()));
});

beforeEach(() => {
  expressErrors = [];
  expressRequestUrls = [];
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
const signedSessionCookies = async (appUser: Partial<AppUser>): Promise<string> => {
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

/** Connects, emits inspectorJoin, and resolves with the inspectorUpdate payload or null. */
const inspectorJoinResult = async (cookies?: string): Promise<ServerSocketStatus | null> => {
  const client = io(baseUrl, {
    path: "/api/socket",
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: cookies ? { Cookie: cookies } : undefined,
  });
  try {
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    const update = new Promise<ServerSocketStatus>((resolve) =>
      client.once("inspectorUpdate", resolve)
    );
    client.emit("inspectorJoin");
    return await Promise.race([
      update,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
    ]);
  } finally {
    client.disconnect();
  }
};

// VDP-3656: inspectorJoin exposed the super-admin-only visitor list to any socket.
describe("inspectorJoin over a real Socket.IO connection", () => {
  test("a socket without a session cookie receives no visitor list", async () => {
    expect(await inspectorJoinResult()).toBeNull();
  });

  test("a socket with a forged unsigned session cookie receives no visitor list", async () => {
    const forged = Buffer.from(
      JSON.stringify({ appUser: { username: "x", isSuperAdmin: true } })
    ).toString("base64");
    expect(await inspectorJoinResult(`aegis-session=${forged}`)).toBeNull();
  });

  test("a socket with a non-super-admin session receives no visitor list", async () => {
    const cookies = await signedSessionCookies({ username: "editor", isSuperAdmin: false });
    expect(await inspectorJoinResult(cookies)).toBeNull();
  });

  test("a socket with a super-admin session receives the visitor list", async () => {
    const cookies = await signedSessionCookies({ username: "root", isSuperAdmin: true });
    expect(await inspectorJoinResult(cookies)).toEqual({ visitorsData: [] });
  });
});
