// @vitest-environment node
import { createServer } from "node:http";
import express from "express";
import supertest from "supertest";
import { Repo } from "@automerge/automerge-repo/slim";
import type { DocHandle } from "@automerge/automerge-repo/slim";
import { MemoryStorage } from "../helpers/memoryStorage";
import {
  BrowserWebSocketClientAdapter,
  NodeWSServerAdapter,
} from "@automerge/automerge-repo-network-websocket";
import { WebSocketServer } from "isomorphic-ws";
import { Server } from "socket.io";
import { io as connectSocket, type Socket } from "socket.io-client";
import { archiveMission } from "server/automerge/archiveMission";
import { missionAccess } from "server/automerge/missionAccess";
import { refreshMissionCatalog } from "server/automerge/missionCatalogRuntime";
import { releaseMissionDocument } from "server/automerge/releaseMissionDocument";
import { globalValues } from "server/express/global";
import { setupSocketIO } from "server/express/sockets";
import missionRouter from "server/express/routes/missionAutomerge";
import { setupMaestroNamespace } from "server/maestro/v2/sockets-maestro";
import { setupDustNamespace } from "server/dust/v1/sockets-dust";
import { generateBlankMission } from "store/storeUtils/mission";
import { generateBlankRex } from "store/storeUtils/rex";

const mocks = vi.hoisted(() => ({ listings: vi.fn() }));
vi.mock("server/express/routes/docListing", () => ({ getAutomergeDocListing: mocks.listings }));
vi.mock(import("server/automerge/missionCatalogRuntime"), async (importOriginal) => ({
  ...(await importOriginal()),
  refreshMissionCatalog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("utils/permissions", () => ({
  hasPerms: () => true,
  emssTokenIsValid: () => true,
  dustTokenIsValid: () => true,
}));

let repo: Repo;
let storage: MemoryStorage;
let wss: WebSocketServer;
let io: Server;
let baseUrl: string;
let handle: DocHandle<Mission>;
let other: DocHandle<Mission>;
let clients: Repo[];
let sockets: Socket[];

async function syncClient() {
  const adapter = new BrowserWebSocketClientAdapter(baseUrl.replace("http", "ws") + "/automerge");
  const client = new Repo({ network: [adapter] });
  clients.push(client);
  return { client, adapter };
}

async function socketClient(namespace = "") {
  const socket = connectSocket(baseUrl + namespace, {
    transports: ["polling"],
    forceNew: true,
    reconnection: false,
    auth: { token: "test-token" },
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  return socket;
}

beforeEach(async () => {
  vi.clearAllMocks();
  missionAccess.restoreArchives([]);
  clients = [];
  sockets = [];
  const app = express();
  app.use(express.json());
  app.use("/mission", missionRouter);
  const server = createServer(app);
  io = new Server(server);
  wss = new WebSocketServer({ server, path: "/automerge" });
  const adapter = new NodeWSServerAdapter(wss);
  storage = new MemoryStorage();
  repo = new Repo({
    storage,
    network: [adapter],
    shareConfig: {
      announce: async () => false,
      access: (_peerId, documentId) => missionAccess.canSync(documentId),
    },
  });
  globalValues.automergeRepo = repo;
  globalValues.socketio = io;
  globalValues.appVersion = { version: "test", gitCommit: "test", serverEpochUuid: "test" };
  globalValues.serverSocketStatus.visitorsData = [];
  globalValues.maestroV2.visitorData = {};
  globalValues.maestroV2.docHandles.clear();
  globalValues.maestroV2.docListeners.clear();
  globalValues.maestroV2.evaSubscriptions.clear();
  globalValues.dustV1.visitorData = {};
  globalValues.dustV1.docHandles.clear();
  globalValues.dustV1.docListeners.clear();
  setupSocketIO();
  setupMaestroNamespace(io);
  setupDustNamespace(io);
  handle = repo.create(generateBlankMission({ id: 42, name: "Archived mission" }));
  other = repo.create(generateBlankMission({ id: 43, name: "Active mission" }));
  mocks.listings.mockImplementation(async ([id]: number[]) => [
    { missionId: id, automergeUrl: id === 42 ? handle.url : other.url },
  ]);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterEach(async () => {
  for (const socket of sockets) socket.disconnect();
  for (const client of clients) await client.shutdown();
  await repo.shutdown();
  for (const socket of wss.clients) socket.terminate();
  await new Promise<void>((resolve) => wss.close(() => resolve()));
  await new Promise<void>((resolve) => io.close(() => resolve()));
  clearInterval(globalValues.socketInterval);
  globalValues.socketInterval = null;
  globalValues.socketio = null;
  globalValues.maestroV2.socketio = null;
  globalValues.dustV1.socketio = null;
  missionAccess.restoreArchives([]);
});

test("archiving severs mission clients, releases running documents and preserves saved data", async () => {
  const rex = generateBlankRex({ isRunning: true, evaUuid: "eva" });
  handle.change((mission) => {
    mission.rexes[rex.uuid] = rex;
    mission.description = "Latest saved work";
  });
  const first = await syncClient();
  const second = await syncClient();
  await first.client.find(handle.url);
  const otherClientHandle = await second.client.find<Mission>(other.url);
  const browser = await socketClient();
  browser.emit("visitorJoin", {
    clientAppVersion: globalValues.appVersion,
    connectedAt: Date.now(),
  });
  browser.emit("visitorPageChange", { page: "mission", missionId: 42, permission: "editor" });
  const rooms = io.of("/").adapter.rooms;
  await vi.waitFor(() => expect(rooms.get("42")?.has(browser.id)).toBe(true));
  const maestro = await socketClient("/maestro/v2");
  const dust = await socketClient("/dust/v1");
  for (const socket of [maestro, dust]) {
    expect(
      await socket.timeout(2_000).emitWithAck("missionJoin", 42, { name: "Test", connectedAt: 1 })
    ).toMatchObject({ status: "success" });
  }
  globalValues.maestroV2.evaSubscriptions.set(42, ["eva"]);
  globalValues.maestroV2.evaSubscriptions.set(43, ["keep"]);

  expect(
    (await supertest(baseUrl).post("/mission/archive").send({ missionId: 42, archive: true }))
      .status
  ).toBe(200);

  expect(repo.handles[handle.documentId]).toBeUndefined();
  expect(repo.handles[other.documentId]).toBe(other);
  await vi.waitFor(() => {
    expect(first.adapter.socket?.readyState).toBe(3);
    expect(maestro.connected).toBe(false);
    expect(dust.connected).toBe(false);
  });
  expect(rooms.has("42")).toBe(false);
  const visitor = globalValues.serverSocketStatus.visitorsData.find(
    (v) => v.socketId === browser.id
  );
  expect(visitor).toMatchObject({ missionId: null, permission: null });
  browser.emit("visitorPageChange", { page: "mission", missionId: 43, permission: "viewer" });
  await vi.waitFor(() => expect(rooms.get("43")?.has(browser.id)).toBe(true));
  expect(second.adapter.socket?.readyState).toBe(1);
  expect(globalValues.maestroV2.docHandles.has(42)).toBe(false);
  expect(globalValues.dustV1.docHandles.has(42)).toBe(false);
  expect(globalValues.maestroV2.docListeners.has(42)).toBe(false);
  expect(globalValues.dustV1.docListeners.has(42)).toBe(false);
  expect(globalValues.maestroV2.evaSubscriptions.has(42)).toBe(false);
  expect(globalValues.maestroV2.evaSubscriptions.get(43)).toEqual(["keep"]);

  other.change((mission) => {
    mission.description = "Still connected";
  });
  await vi.waitFor(() => expect(otherClientHandle.doc().description).toBe("Still connected"));
  const reader = new Repo({ storage });
  clients.push(reader);
  const saved = await reader.find<Mission>(handle.url);
  expect(saved.doc()).toMatchObject({
    description: "Latest saved work",
    archivedAt: expect.any(Number),
  });
  expect(saved.doc().rexes[rex.uuid].isRunning).toBe(true);
});

test("evicted documents no longer count towards a peer's active syncs", async () => {
  const { client } = await syncClient();
  await client.find(handle.url);
  const active = await client.find<Mission>(other.url);
  await repo.flush([handle.documentId]);
  await releaseMissionDocument(repo, handle.documentId);
  missionAccess.disconnectDocument(repo, handle.documentId);
  other.change((mission) => {
    mission.name = "Still syncing";
  });
  await vi.waitFor(() => expect(active.doc().name).toBe("Still syncing"));
});

test("archived missions deny reconnects without loading, and unarchiving restores access", async () => {
  await archiveMission(42, true);
  const find = vi.spyOn(repo, "find");
  const blocked = await syncClient();
  const unavailable = await blocked.client.find(handle.url, { allowableStates: ["unavailable"] });
  expect(unavailable.isUnavailable()).toBe(true);
  expect(find).not.toHaveBeenCalled();
  expect(repo.handles[handle.documentId]).toBeUndefined();

  for (const namespace of ["/maestro/v2", "/dust/v1"]) {
    const socket = await socketClient(namespace);
    expect(
      await socket.timeout(2_000).emitWithAck("missionJoin", 42, { name: "Retry", connectedAt: 1 })
    ).toMatchObject({ status: "error", message: "Mission is archived" });
    await vi.waitFor(() => expect(socket.connected).toBe(false));
    const resync = await socketClient(namespace);
    expect(await resync.timeout(2_000).emitWithAck("getEverything", 42)).toMatchObject({
      status: "error",
      message: "Mission is archived",
    });
    await vi.waitFor(() => expect(resync.connected).toBe(false));
  }
  const browser = await socketClient();
  browser.emit("visitorJoin", {
    clientAppVersion: globalValues.appVersion,
    connectedAt: Date.now(),
  });
  browser.emit("visitorPageChange", { page: "mission", missionId: 42, permission: "viewer" });
  await vi.waitFor(() =>
    expect(globalValues.serverSocketStatus.visitorsData[0]).toMatchObject({
      socketId: browser.id,
      page: "mission",
      missionId: null,
      permission: null,
    })
  );
  expect(io.of("/").adapter.rooms.has("42")).toBe(false);
  expect(find).not.toHaveBeenCalled();

  await archiveMission(42, false);
  const enabled = await syncClient();
  expect((await enabled.client.find<Mission>(handle.url)).doc().archivedAt).toBeNull();
});

test.each(["/maestro/v2", "/dust/v1"])(
  "archiving cancels a pending %s join before it can reload the document",
  async (namespace) => {
    let finishLookup: (listings: AutomergeDocListing[]) => void;
    mocks.listings.mockReturnValueOnce(new Promise((resolve) => (finishLookup = resolve)));
    const socket = await socketClient(namespace);
    socket.emit("missionJoin", 42, { name: "Joining", connectedAt: 1 });
    await vi.waitFor(() => expect(mocks.listings).toHaveBeenCalled());
    await archiveMission(42, true);
    const find = vi.spyOn(repo, "find");
    finishLookup([{ missionId: 42, automergeUrl: handle.url }]);
    await vi.waitFor(() => expect(socket.connected).toBe(false));
    expect(find).not.toHaveBeenCalled();
    expect(repo.handles[handle.documentId]).toBeUndefined();
  }
);

test("startup archive metadata blocks sync without loading documents", async () => {
  missionAccess.restoreArchives([{ missionId: 42, automergeUrl: handle.url }]);
  expect(missionAccess.isArchived(42)).toBe(true);
  expect(await missionAccess.canSync(handle.documentId)).toBe(false);
  expect(await missionAccess.canSync(other.documentId)).toBe(true);
});

test("failed persistence keeps archive access closed and retains the document for retry", async () => {
  vi.mocked(refreshMissionCatalog).mockRejectedValueOnce(new Error("Save failed"));
  await expect(archiveMission(42, true)).rejects.toThrow("Save failed");
  expect(await missionAccess.canSync(handle.documentId)).toBe(false);
  expect(repo.handles[handle.documentId]).toBe(handle);
  await archiveMission(42, true);
  expect(repo.handles[handle.documentId]).toBeUndefined();
});

test("overlapping unarchive and archive requests leave the saved mission disabled and unloaded", async () => {
  await archiveMission(42, true);
  let finishSave: () => void;
  vi.mocked(refreshMissionCatalog).mockImplementationOnce(
    () => new Promise<boolean>((resolve) => (finishSave = () => resolve(true)))
  );
  const enabling = archiveMission(42, false);
  await vi.waitFor(() => expect(finishSave).toBeTypeOf("function"));
  const disabling = archiveMission(42, true);
  finishSave();
  await Promise.all([enabling, disabling]);
  expect(await missionAccess.canSync(handle.documentId)).toBe(false);
  expect(repo.handles[handle.documentId]).toBeUndefined();
  const reader = new Repo({ storage });
  clients.push(reader);
  expect((await reader.find<Mission>(handle.url)).doc().archivedAt).toBeGreaterThan(0);
});
