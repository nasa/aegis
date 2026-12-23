// @vitest-environment node
// Loads the Automerge WebAssembly module that the slim repo entry point expects.
import "@automerge/automerge";
import { Repo } from "@automerge/automerge-repo/slim";
import type { Message, NetworkAdapterInterface, PeerId } from "@automerge/automerge-repo/slim";
import {
  BrowserWebSocketClientAdapter,
  NodeWSServerAdapter,
} from "@automerge/automerge-repo-network-websocket";
import { WebSocketServer } from "isomorphic-ws";
import type { AddressInfo } from "node:net";
import { VersionGatedNetworkAdapter } from "client/automerge-network-adapter";
import { AuthorizedNetworkAdapter } from "server/automerge/authorizedNetworkAdapter";
import { globalValues } from "server/express/global";

type TestDoc = { items: number[] };

const SERVER_EPOCH = "8f14e45f-ceea-467a-9c3e-1b2c3d4e5f60";
const REPO_PEER_ID = "browser-tab" as PeerId;

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return condition();
}

/**
 * Connects a client repo to a server repo configured like the AEGIS server (no storage, never
 * announces documents) over a real websocket.
 */
async function connectClientAndServer(makeClientAdapter: (url: string) => NetworkAdapterInterface) {
  const webSocketServer = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => webSocketServer.once("listening", () => resolve()));
  const { port } = webSocketServer.address() as AddressInfo;

  const serverAdapter = new NodeWSServerAdapter(webSocketServer);
  const serverRepo = new Repo({
    network: [serverAdapter],
    peerId: "storage-server" as PeerId,
    sharePolicy: async () => false,
  });
  let syncMessagesReceivedByServer = 0;
  serverRepo.on("doc-metrics", (event) => {
    if (event.type === "receive-sync-message") syncMessagesReceivedByServer += 1;
  });

  const serverHandle = serverRepo.create<TestDoc>({ items: [] });
  const clientRepo = new Repo({
    network: [makeClientAdapter(`ws://localhost:${port}/`)],
    peerId: REPO_PEER_ID,
  });
  const clientHandle = await clientRepo.find<TestDoc>(serverHandle.url);

  return {
    webSocketServer,
    serverAdapter,
    serverRepo,
    serverHandle,
    clientHandle,
    syncMessagesReceivedByServer: () => syncMessagesReceivedByServer,
    close: async () => {
      await clientRepo.shutdown();
      await serverRepo.shutdown();
      await new Promise((resolve) => webSocketServer.close(resolve));
    },
  };
}

/**
 * Loses one server sync message carrying a server edit, then drops the client's websocket so it
 * reconnects without its repo being recreated, as a browser tab does when its connection drops
 * without a page reload.
 */
async function loseServerSyncMessageThenReconnect(
  connection: Awaited<ReturnType<typeof connectClientAndServer>>
): Promise<{ peerIdBefore: PeerId; peerIdAfter: PeerId }> {
  const { serverAdapter, serverRepo, serverHandle, webSocketServer } = connection;
  const peerIdBefore = serverRepo.peers[0];
  const deliverToSocket = serverAdapter.send.bind(serverAdapter);
  let dropNextSyncMessage = true;
  let droppedSyncMessage = false;
  serverAdapter.send = (message: Message) => {
    if (dropNextSyncMessage && message.type === "sync") {
      dropNextSyncMessage = false;
      droppedSyncMessage = true;
      return;
    }
    deliverToSocket(message);
  };

  serverHandle.change((doc) => {
    doc.items.push(1);
  });
  expect(await waitFor(() => droppedSyncMessage, 2000)).toBe(true);

  webSocketServer.clients.forEach((socket) => socket.terminate());
  expect(await waitFor(() => serverRepo.peers.length === 0, 2000)).toBe(true);
  // The version-gated adapter retries on its 5 second epoch poll.
  expect(await waitFor(() => serverRepo.peers.length === 1, 8000)).toBe(true);
  return { peerIdBefore, peerIdAfter: serverRepo.peers[0] };
}

describe("Automerge sync after a lost server message and a reconnect", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ version: "test", gitCommit: "test", serverEpochUuid: SERVER_EPOCH }),
      }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("VersionGatedNetworkAdapter reconnects with a new peer id and syncs the lost edit", async () => {
    const connection = await connectClientAndServer(
      (url) =>
        new VersionGatedNetworkAdapter({
          url,
          serverEpochUuid: SERVER_EPOCH,
        }) as unknown as NetworkAdapterInterface
    );
    try {
      expect(await waitFor(() => connection.clientHandle.isReady(), 2000)).toBe(true);
      const { peerIdBefore, peerIdAfter } = await loseServerSyncMessageThenReconnect(connection);
      expect(peerIdBefore).toMatch(/^browser-tab-[a-z0-9]{1,3}$/);
      expect(peerIdAfter).toMatch(/^browser-tab-[a-z0-9]{1,3}$/);
      expect(peerIdAfter).not.toBe(peerIdBefore);

      expect(await waitFor(() => connection.clientHandle.doc()?.items.length === 1, 2000)).toBe(
        true
      );
      // Once in sync, the two sides stop exchanging sync messages.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const messagesAfterSync = connection.syncMessagesReceivedByServer();
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(connection.syncMessagesReceivedByServer() - messagesAfterSync).toBeLessThan(5);
    } finally {
      await connection.close();
    }
  }, 20_000);

  test("reconnecting with the same peer id loops without syncing the lost edit", async () => {
    const connection = await connectClientAndServer(
      (url) => new BrowserWebSocketClientAdapter(url, 100)
    );
    try {
      expect(await waitFor(() => connection.clientHandle.isReady(), 2000)).toBe(true);
      const { peerIdBefore, peerIdAfter } = await loseServerSyncMessageThenReconnect(connection);
      expect(peerIdAfter).toBe(peerIdBefore);

      const messagesBefore = connection.syncMessagesReceivedByServer();
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(connection.syncMessagesReceivedByServer() - messagesBefore).toBeGreaterThan(50);
      expect(connection.clientHandle.doc()?.items.length).toBe(0);
    } finally {
      await connection.close();
    }
  }, 20_000);

  test("view-only edit triggers 1008 close and redirects to /versionCheck instead of breaking the tab", async () => {
    const fakeWindow = { location: { pathname: "/mission/34", search: "", href: "" } };
    vi.stubGlobal("window", fakeWindow);

    const webSocketServer = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => webSocketServer.once("listening", () => resolve()));
    const { port } = webSocketServer.address() as AddressInfo;

    const serverAdapter = new AuthorizedNetworkAdapter(webSocketServer);
    const viewOnlyUser: AppUser = {
      id: 77,
      username: "viewer-reload-test",
      isAdmin: false,
      isSuperAdmin: false,
      permissionList: [{ missionId: 34, permissions: { view: true, edit: false } }],
    };
    webSocketServer.on("connection", (ws) => {
      serverAdapter.authorize(ws, viewOnlyUser);
    });
    const serverRepo = new Repo({
      network: [serverAdapter],
      peerId: "storage-server" as PeerId,
      sharePolicy: async () => false,
    });
    const serverHandle = serverRepo.create<TestDoc>({ items: [1] });

    const originalOrm = globalValues.orm;
    globalValues.orm = {
      em: {
        fork: () => ({
          findOne: async (_model: unknown, where: { automergeUrl?: string }) =>
            where.automergeUrl === serverHandle.url ? { missionId: 34 } : null,
        }),
      },
    } as unknown as GlobalValues["orm"];

    const clientAdapter = new VersionGatedNetworkAdapter({
      url: `ws://localhost:${port}/`,
      serverEpochUuid: SERVER_EPOCH,
    });
    const clientRepo = new Repo({
      network: [clientAdapter as unknown as NetworkAdapterInterface],
      peerId: REPO_PEER_ID,
    });

    try {
      const clientHandle = await clientRepo.find<TestDoc>(serverHandle.url);
      expect(await waitFor(() => clientHandle.doc()?.items.length === 1, 2000)).toBe(true);

      // Push a change from the view-only client; the server closes with 1008 and the adapter
      // blocks reconnects and redirects for a clean reload.
      clientHandle.change((doc) => {
        doc.items.push(2);
      });

      expect(
        await waitFor(
          () =>
            fakeWindow.location.href ===
            "/versionCheck?reason=permissions&returnUrl=%2Fmission%2F34",
          3000
        )
      ).toBe(true);
      expect(serverHandle.doc()?.items).toEqual([1]);
    } finally {
      globalValues.orm = originalOrm;
      await clientRepo.shutdown();
      await serverRepo.shutdown();
      await new Promise((resolve) => webSocketServer.close(resolve));
    }
  }, 20_000);
});
