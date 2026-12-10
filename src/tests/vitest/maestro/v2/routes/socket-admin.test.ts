import express from "express";
import type { Request, Response, NextFunction } from "express";
import supertest from "supertest";
import { Server } from "socket.io";
import { createServer } from "node:http";
import { globalValues } from "server/express/global";
import router from "server/express/routes/socket/maestroV2";
import { serverLogger } from "utils/logging/serverLogger";
import type { MaestroVersionDebugInfo } from "server/maestro/v2/types/socketioMaestro";

vi.mock("server/maestro/v2/sockets-maestro-emitters", () => ({
  buildDebugInfo: (): MaestroVersionDebugInfo => ({
    docListenerMissionIds: [],
    evaSubscriptions: {},
    visitors: {},
  }),
}));

const app = express();
app.use(express.json());
app.use((req: Request, _res: Response, next: NextFunction) => {
  // Exercise authorization without requiring a database or session signing keys.
  if (req.headers["x-test-role"]) {
    req.session = {
      appUser: { username: "admin", isSuperAdmin: req.headers["x-test-role"] === "superadmin" },
    } as unknown as typeof req.session;
  }
  next();
});
app.use("/api/v1/socket/maestroV2", router);

const endpoint = "/api/v1/socket/maestroV2";
let io: Server;

beforeEach(() => {
  io = new Server(createServer());
  globalValues.maestroV2.socketio = io.of("/maestro/v2");
});

afterEach(async () => {
  await io.close();
  globalValues.maestroV2.socketio = null;
});

test.each([undefined, "admin", "viewer"])(
  "rejects monitoring and disconnect for %s",
  async (role) => {
    for (const request of [
      supertest(app).get(endpoint),
      supertest(app).post(`${endpoint}/disconnect`),
    ]) {
      if (role) request.set("x-test-role", role);
      const response = await request.send({ socketId: "maestro-client" });
      expect(response.status).toBe(401);
    }
  }
);

test("super admins can monitor without an EMSS token", async () => {
  const response = await supertest(app).get(endpoint).set("x-test-role", "superadmin");
  expect(response.status).toBe(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.body).toEqual({ docListenerMissionIds: [], evaSubscriptions: {}, visitors: {} });
});

test.each([undefined, null, "", "  ", 123, ["client"]])(
  "rejects invalid socket ID %s",
  async (socketId) => {
    const response = await supertest(app)
      .post(`${endpoint}/disconnect`)
      .set("x-test-role", "superadmin")
      .send({ socketId });
    expect(response.status).toBe(400);
  }
);

test("does not disconnect clients outside the Maestro namespace", async () => {
  const disconnect = vi.fn();
  io.of("/").sockets.set("app-client", { disconnect } as never);
  const response = await supertest(app)
    .post(`${endpoint}/disconnect`)
    .set("x-test-role", "superadmin")
    .send({ socketId: "app-client" });
  expect(response.status).toBe(404);
  expect(disconnect).not.toHaveBeenCalled();
  io.of("/").sockets.clear();
});

test("disconnects only the selected Maestro namespace socket and logs the administrator", async () => {
  const disconnect = vi.fn();
  const otherDisconnect = vi.fn();
  const log = vi.spyOn(serverLogger, "info");
  globalValues.maestroV2.socketio.sockets.set("selected", { disconnect } as never);
  globalValues.maestroV2.socketio.sockets.set("other", { disconnect: otherDisconnect } as never);
  const response = await supertest(app)
    .post(`${endpoint}/disconnect`)
    .set("x-test-role", "superadmin")
    .send({ socketId: "selected" });
  expect(response.status).toBe(200);
  expect(disconnect).toHaveBeenCalledExactlyOnceWith();
  expect(otherDisconnect).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ appUsername: "admin", socketId: "selected" })
  );
  expect(response.body.visitors).toEqual({});
  globalValues.maestroV2.socketio.sockets.clear();
  log.mockRestore();
});
