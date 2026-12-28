// @vitest-environment node
import { createServer } from "node:http";
import express from "express";
import supertest from "supertest";
import { Repo } from "@automerge/automerge-repo/slim";
import type { DocHandle } from "@automerge/automerge-repo/slim";
import { MemoryStorage } from "../helpers/memoryStorage";
import { BrowserWebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket";
import { WebSocketServer } from "isomorphic-ws";
import { Server } from "socket.io";
import { io as connectSocket, type Socket } from "socket.io-client";
import { archiveMission } from "server/automerge/archiveMission";
import { AuthorizedNetworkAdapter } from "server/automerge/authorizedNetworkAdapter";
import { missionIsArchivedInCatalog } from "server/automerge/missionCatalog";
import { refreshMissionCatalog } from "server/automerge/missionCatalogRuntime";
import { globalValues } from "server/express/global";
import { setupSocketIO } from "server/express/sockets";
import missionRouter from "server/express/routes/missionAutomerge";
import { setupMaestroNamespace } from "server/maestro/v2/sockets-maestro";
import { setupDustNamespace } from "server/dust/v1/sockets-dust";
import { generateBlankMission } from "store/storeUtils/mission";
import { generateBlankRex } from "store/storeUtils/rex";

/** In-memory stand-in for the catalog's archivedAt column, keyed by mission id. */
const mocks = vi.hoisted(() => ({
  listings: vi.fn(),
  catalogArchivedAt: new Map<number, number>(),
}));
vi.mock("server/express/routes/docListing", () => ({ getAutomergeDocListing: mocks.listings }));
vi.mock(import("server/automerge/missionCatalogRuntime"), async (importOriginal) => ({
  ...(await importOriginal()),
  refreshMissionCatalog: vi.fn(),
}));
vi.mock(import("server/automerge/missionCatalog"), async (importOriginal) => ({
  ...(await importOriginal()),
  missionIsArchivedInCatalog: vi.fn(async (missionId: number) =>
    Boolean(mocks.catalogArchivedAt.get(missionId))
  ),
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

/** Asserts that the server answers a fresh sync request for the document with doc-unavailable. */
async function expectSyncRefused(url: DocHandle<Mission>["url"]) {
  const { client } = await syncClient();
  const refused = await client.find(url, { allowableStates: ["unavailable"] });
  expect(refused.isUnavailable()).toBe(true);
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
  mocks.catalogArchivedAt.clear();
  // Writes the document's archive status to the in-memory catalog, as the real summary does.
  vi.mocked(refreshMissionCatalog).mockImplementation(async (_repo, missionHandle) => {
    const mission = missionHandle.doc();
    mocks.catalogArchivedAt.set(mission.id, mission.archivedAt ?? 0);
    return true;
  });
  clients = [];
  sockets = [];
  const app = express();
  app.use(express.json());
  app.use("/mission", missionRouter);
  const server = createServer(app);
  io = new Server(server);
  wss = new WebSocketServer({ server, path: "/automerge" });
  const adapter = new AuthorizedNetworkAdapter(wss);
  // Registered before the repo connects the adapter, so every socket is authorized before its
  // first message. Upgrade authentication is covered by the adapter's own tests.
  wss.on("connection", (socket) =>
    adapter.authorize(socket, { id: 1, username: "ArchiveTester", permissionList: [] })
  );
  globalValues.orm = {
    em: {
      fork: () => ({
        findOne: async (_model: unknown, where: { automergeUrl?: string }) =>
          where.automergeUrl === handle.url
            ? { missionId: 42 }
            : where.automergeUrl === other.url
              ? { missionId: 43 }
              : null,
      }),
    },
  } as unknown as GlobalValues["orm"];
  storage = new MemoryStorage();
  repo = new Repo({ storage, network: [adapter], sharePolicy: async () => false });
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
});

test("archiving notifies mission tabs and Maestro/DUST without removing them, refuses sync without closing sockets, releases running documents and preserves saved data", async () => {
  const rex = generateBlankRex({ isRunning: true, evaUuid: "eva" });
  handle.change((mission) => {
    mission.rexes[rex.uuid] = rex;
    mission.description = "Latest saved work";
  });
  // One Automerge socket carries both missions, as in a tab that navigated between them.
  const tab = await syncClient();
  const archivedClientHandle = await tab.client.find<Mission>(handle.url);
  const otherClientHandle = await tab.client.find<Mission>(other.url);
  const browser = await socketClient();
  const archivedNotices: number[] = [];
  browser.on("missionArchived", (missionId: number) => archivedNotices.push(missionId));
  browser.emit("visitorJoin", {
    clientAppVersion: globalValues.appVersion,
    connectedAt: Date.now(),
  });
  browser.emit("visitorPageChange", { page: "mission", missionId: 42, permission: "editor" });
  const rooms = io.of("/").adapter.rooms;
  await vi.waitFor(() => expect(rooms.get("mission:42")?.has(browser.id)).toBe(true));
  const maestro = await socketClient("/maestro/v2");
  const dust = await socketClient("/dust/v1");
  const externalArchivedNotices: string[] = [];
  maestro.on("missionArchived", (missionId: number) =>
    externalArchivedNotices.push(`maestro:${missionId}`)
  );
  dust.on("missionArchived", (missionId: number) =>
    externalArchivedNotices.push(`dust:${missionId}`)
  );
  for (const socket of [maestro, dust]) {
    expect(
      await socket.timeout(2_000).emitWithAck("missionJoin", 42, { name: "Test", connectedAt: 1 })
    ).toMatchObject({ status: "success", message: "Joined mission 42" });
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
    expect(archivedNotices).toEqual([42]);
    expect(externalArchivedNotices.sort()).toEqual(["dust:42", "maestro:42"]);
  });
  // Every visitor stays in its room so it can be told when the mission is unarchived
  expect(rooms.get("mission:42")?.has(browser.id)).toBe(true);
  const visitor = globalValues.serverSocketStatus.visitorsData.find(
    (v) => v.socketId === browser.id
  );
  expect(visitor).toMatchObject({ missionId: 42, permission: "editor" });
  expect(maestro.connected).toBe(true);
  expect(dust.connected).toBe(true);
  expect(globalValues.maestroV2.visitorData[42]).toEqual([
    expect.objectContaining({ socketId: maestro.id }),
  ]);
  expect(globalValues.dustV1.visitorData[42]).toEqual([
    expect.objectContaining({ socketId: dust.id }),
  ]);
  // Without document listeners or handles, nothing is sent to or accepted from Maestro and DUST
  expect(globalValues.maestroV2.docHandles.has(42)).toBe(false);
  expect(globalValues.dustV1.docHandles.has(42)).toBe(false);
  expect(globalValues.maestroV2.docListeners.has(42)).toBe(false);
  expect(globalValues.dustV1.docListeners.has(42)).toBe(false);
  expect(globalValues.maestroV2.evaSubscriptions.has(42)).toBe(false);
  expect(globalValues.maestroV2.evaSubscriptions.get(43)).toEqual(["keep"]);
  expect(await maestro.timeout(2_000).emitWithAck("subscribeToEva", 42, "eva")).toMatchObject({
    status: "error",
  });
  expect(globalValues.maestroV2.evaSubscriptions.has(42)).toBe(false);

  // The shared socket stays open and keeps syncing the other mission until a client tries to push
  // changes to the archived mission, which closes the socket so the client reloads and discards
  // unaccepted local edits.
  other.change((mission) => {
    mission.description = "Still connected";
  });
  await vi.waitFor(() => expect(otherClientHandle.doc().description).toBe("Still connected"));
  expect(tab.adapter.socket?.readyState).toBe(1);

  const socketClosed = new Promise<{ code: number; reason: string }>((resolve) => {
    tab.adapter.socket?.addEventListener("close", (event) =>
      resolve({ code: event.code, reason: event.reason })
    );
  });
  archivedClientHandle.change((mission) => {
    mission.description = "Edited after archive";
  });
  expect(await socketClosed).toEqual({ code: 1008, reason: "Mission archived" });
  await repo.flush();
  const reader = new Repo({ storage });
  clients.push(reader);
  const saved = await reader.find<Mission>(handle.url);
  expect(saved.doc()).toMatchObject({
    description: "Latest saved work",
    archivedAt: expect.any(Number),
  });
  expect(saved.doc().rexes[rex.uuid].isRunning).toBe(true);
});

test("archived missions keep new visitors without loading, and unarchiving reloads tabs and resumes Maestro and DUST", async () => {
  const rex = generateBlankRex({ isRunning: true, evaUuid: "eva" });
  handle.change((mission) => {
    mission.rexes[rex.uuid] = rex;
  });
  await archiveMission(42, true);
  const find = vi.spyOn(repo, "find");
  await expectSyncRefused(handle.url);
  expect(find).not.toHaveBeenCalled();
  expect(repo.handles[handle.documentId]).toBeUndefined();

  const externalEvents: string[] = [];
  const externalSockets: Record<string, Socket> = {};
  for (const namespace of ["/maestro/v2", "/dust/v1"]) {
    const socket = await socketClient(namespace);
    externalSockets[namespace] = socket;
    for (const event of ["missionArchived", "missionUnarchived", "dataAll", "posEntriesUpdate"]) {
      socket.on(event, () => externalEvents.push(`${namespace}:${event}`));
    }
    expect(
      await socket.timeout(2_000).emitWithAck("missionJoin", 42, { name: "Retry", connectedAt: 1 })
    ).toMatchObject({
      status: "success",
      message: expect.stringContaining("The mission is archived"),
    });
    expect(await socket.timeout(2_000).emitWithAck("getEverything", 42)).toMatchObject({
      status: "error",
      message: "Mission is archived",
    });
    expect(socket.connected).toBe(true);
  }
  await vi.waitFor(() =>
    expect([...externalEvents].sort()).toEqual([
      "/dust/v1:missionArchived",
      "/maestro/v2:missionArchived",
    ])
  );
  expect(globalValues.maestroV2.visitorData[42]).toHaveLength(1);
  expect(globalValues.dustV1.visitorData[42]).toHaveLength(1);

  // A tab that joins an archived mission, for example after missing the archive while
  // disconnected, is told so and stays in the room.
  const browser = await socketClient();
  const archiveNotices: string[] = [];
  browser.on("missionArchived", (missionId: number) =>
    archiveNotices.push(`archived:${missionId}`)
  );
  browser.on("missionUnarchived", (missionId: number) =>
    archiveNotices.push(`unarchived:${missionId}`)
  );
  browser.emit("visitorJoin", {
    clientAppVersion: globalValues.appVersion,
    connectedAt: Date.now(),
  });
  browser.emit("visitorPageChange", { page: "mission", missionId: 42, permission: "viewer" });
  await vi.waitFor(() => expect(archiveNotices).toEqual(["archived:42"]));
  expect(globalValues.serverSocketStatus.visitorsData[0]).toMatchObject({
    socketId: browser.id,
    page: "mission",
    missionId: 42,
    permission: "viewer",
  });
  expect(io.of("/").adapter.rooms.get("mission:42")?.has(browser.id)).toBe(true);
  expect(find).not.toHaveBeenCalled();

  externalEvents.length = 0;
  await archiveMission(42, false);

  // Unarchiving clears archivedAt in the document and the catalog
  expect(repo.handles[handle.documentId].doc().archivedAt).toBeNull();
  expect(await missionIsArchivedInCatalog(42)).toBe(false);
  // Maestro and DUST are told, but no data is sent until the next document change
  await vi.waitFor(() => {
    expect(archiveNotices).toEqual(["archived:42", "unarchived:42"]);
    expect([...externalEvents].sort()).toEqual([
      "/dust/v1:missionUnarchived",
      "/maestro/v2:missionUnarchived",
    ]);
  });
  repo.handles[handle.documentId].change((mission) => {
    mission.name = "Unarchived mission";
  });
  await vi.waitFor(() =>
    expect(externalEvents).toEqual(
      expect.arrayContaining(["/maestro/v2:dataAll", "/dust/v1:posEntriesUpdate"])
    )
  );
  expect(globalValues.maestroV2.docListeners.has(42)).toBe(true);
  expect(globalValues.dustV1.docListeners.has(42)).toBe(true);
  // Maestro subscribes to EVAs again after the unarchive
  expect(globalValues.maestroV2.evaSubscriptions.has(42)).toBe(false);
  expect(
    await externalSockets["/dust/v1"].timeout(2_000).emitWithAck("getEverything", 42)
  ).toMatchObject({ status: "success" });
  const enabled = await syncClient();
  expect((await enabled.client.find<Mission>(handle.url)).doc().archivedAt).toBeNull();
});

test.each(["/maestro/v2", "/dust/v1"])(
  "archiving cancels a pending %s join before it can reload the document",
  async (namespace) => {
    let finishLookup: (listings: AutomergeDocListing[]) => void;
    mocks.listings.mockReturnValueOnce(new Promise((resolve) => (finishLookup = resolve)));
    const socket = await socketClient(namespace);
    const archivedNotice = new Promise<void>((resolve) =>
      socket.once("missionArchived", () => resolve())
    );
    socket.emit("missionJoin", 42, { name: "Joining", connectedAt: 1 });
    await vi.waitFor(() => expect(mocks.listings).toHaveBeenCalled());
    await archiveMission(42, true);
    await archivedNotice;
    const find = vi.spyOn(repo, "find");
    finishLookup([{ missionId: 42, automergeUrl: handle.url }]);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(find).not.toHaveBeenCalled();
    expect(repo.handles[handle.documentId]).toBeUndefined();
    expect(socket.connected).toBe(true);
    expect(globalValues.maestroV2.docListeners.has(42)).toBe(false);
    expect(globalValues.dustV1.docListeners.has(42)).toBe(false);
  }
);

test.each(["/maestro/v2", "/dust/v1"])(
  "archiving while %s missionJoin awaits the catalog check does not orphan a listener",
  async (namespace) => {
    let finishArchiveCheck: ((archived: boolean) => void) | undefined;
    vi.mocked(missionIsArchivedInCatalog).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishArchiveCheck = resolve;
        })
    );
    const socket = await socketClient(namespace);
    const archivedNotice = new Promise<void>((resolve) =>
      socket.once("missionArchived", () => resolve())
    );
    const joinResponse = socket
      .timeout(2_000)
      .emitWithAck("missionJoin", 42, { name: "Joining", connectedAt: 1 });
    await vi.waitFor(() => expect(finishArchiveCheck).toBeTypeOf("function"));
    await archiveMission(42, true);
    await archivedNotice;

    // The query started before the archive and returns false after it finished. The join loads
    // the document, sees archivedAt, and attaches nothing.
    finishArchiveCheck!(false);
    await joinResponse;

    expect(socket.connected).toBe(true);
    expect(globalValues.maestroV2.docListeners.has(42)).toBe(false);
    expect(globalValues.maestroV2.docHandles.has(42)).toBe(false);
    expect(globalValues.dustV1.docListeners.has(42)).toBe(false);
    expect(globalValues.dustV1.docHandles.has(42)).toBe(false);
  }
);

test("a failed catalog write still refuses sync from the archived document and retains it for retry", async () => {
  vi.mocked(refreshMissionCatalog).mockRejectedValueOnce(new Error("Save failed"));
  await expect(archiveMission(42, true)).rejects.toThrow("Save failed");
  expect(mocks.catalogArchivedAt.has(42)).toBe(false);
  await expectSyncRefused(handle.url);
  expect(repo.handles[handle.documentId]).toBe(handle);
  await archiveMission(42, true);
  expect(repo.handles[handle.documentId]).toBeUndefined();
  await expectSyncRefused(handle.url);
});

/** Joins a Maestro and a DUST socket to mission 42 and records their archive events. */
async function joinExternalSockets() {
  const events: string[] = [];
  for (const namespace of ["/maestro/v2", "/dust/v1"]) {
    const socket = await socketClient(namespace);
    for (const event of ["missionArchived", "missionUnarchived"]) {
      socket.on(event, () => events.push(`${namespace}:${event}`));
    }
    expect(
      await socket.timeout(2_000).emitWithAck("missionJoin", 42, { name: "Test", connectedAt: 1 })
    ).toMatchObject({ status: "success", message: "Joined mission 42" });
  }
  return events;
}

test("archiving removes the Maestro and DUST handles before the catalog write and notifies their rooms after it", async () => {
  const externalEvents = await joinExternalSockets();
  globalValues.maestroV2.evaSubscriptions.set(42, ["eva"]);
  let finishSave: () => void;
  vi.mocked(refreshMissionCatalog).mockImplementationOnce(async (_repo, missionHandle) => {
    await new Promise<void>((resolve) => (finishSave = resolve));
    mocks.catalogArchivedAt.set(missionHandle.doc().id, missionHandle.doc().archivedAt ?? 0);
    return true;
  });

  const archiving = archiveMission(42, true);
  await vi.waitFor(() => expect(finishSave).toBeTypeOf("function"));
  // While the catalog write is in flight, sendMDAU and subscribeToEva find no handle to write to
  expect(globalValues.maestroV2.docHandles.has(42)).toBe(false);
  expect(globalValues.maestroV2.docListeners.has(42)).toBe(false);
  expect(globalValues.maestroV2.evaSubscriptions.has(42)).toBe(false);
  expect(globalValues.dustV1.docHandles.has(42)).toBe(false);
  expect(globalValues.dustV1.docListeners.has(42)).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 25));
  expect(externalEvents).toEqual([]);

  finishSave();
  await archiving;
  await vi.waitFor(() =>
    expect([...externalEvents].sort()).toEqual([
      "/dust/v1:missionArchived",
      "/maestro/v2:missionArchived",
    ])
  );
});

test("a failed catalog write still pauses or resumes Maestro and DUST and notifies every room", async () => {
  const externalEvents = await joinExternalSockets();
  const browser = await socketClient();
  const browserEvents: string[] = [];
  browser.on("missionArchived", () => browserEvents.push("missionArchived"));
  browser.on("missionUnarchived", () => browserEvents.push("missionUnarchived"));
  browser.emit("visitorJoin", {
    clientAppVersion: globalValues.appVersion,
    connectedAt: Date.now(),
  });
  browser.emit("visitorPageChange", { page: "mission", missionId: 42, permission: "editor" });
  await vi.waitFor(() =>
    expect(io.of("/").adapter.rooms.get("mission:42")?.has(browser.id)).toBe(true)
  );

  vi.mocked(refreshMissionCatalog).mockRejectedValueOnce(new Error("Save failed"));
  await expect(archiveMission(42, true)).rejects.toThrow("Save failed");
  expect(handle.doc().archivedAt).toBeGreaterThan(0);
  expect(globalValues.maestroV2.docHandles.has(42)).toBe(false);
  expect(globalValues.maestroV2.docListeners.has(42)).toBe(false);
  expect(globalValues.dustV1.docHandles.has(42)).toBe(false);
  expect(globalValues.dustV1.docListeners.has(42)).toBe(false);
  await vi.waitFor(() => {
    expect(browserEvents).toEqual(["missionArchived"]);
    expect([...externalEvents].sort()).toEqual([
      "/dust/v1:missionArchived",
      "/maestro/v2:missionArchived",
    ]);
  });

  externalEvents.length = 0;
  vi.mocked(refreshMissionCatalog).mockRejectedValueOnce(new Error("Save failed"));
  await expect(archiveMission(42, false)).rejects.toThrow("Save failed");
  expect(handle.doc().archivedAt).toBeNull();
  expect(globalValues.maestroV2.docListeners.has(42)).toBe(true);
  expect(globalValues.maestroV2.docHandles.get(42)).toBe(handle);
  expect(globalValues.dustV1.docListeners.has(42)).toBe(true);
  await vi.waitFor(() => {
    expect(browserEvents).toEqual(["missionArchived", "missionUnarchived"]);
    expect([...externalEvents].sort()).toEqual([
      "/dust/v1:missionUnarchived",
      "/maestro/v2:missionUnarchived",
    ]);
  });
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
  expect(repo.handles[handle.documentId]).toBeUndefined();
  await expectSyncRefused(handle.url);
  const reader = new Repo({ storage });
  clients.push(reader);
  expect((await reader.find<Mission>(handle.url)).doc().archivedAt).toBeGreaterThan(0);
});
