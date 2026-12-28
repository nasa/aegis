// @vitest-environment node
import { EventEmitter } from "node:events";
import { IncomingMessage, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Socket } from "node:net";
import express, { type Request } from "express";
import supertest from "supertest";
import { WebSocketServer } from "isomorphic-ws";
import WebSocket from "isomorphic-ws";
import * as Automerge from "@automerge/automerge";
import { cbor } from "@automerge/automerge-repo/slim";
import type { DocumentId, PeerId } from "@automerge/automerge-repo/slim";
import { createHttpServerWithSocketIo } from "server/express/httpServer";
import { appSession } from "server/express/appSession";
import { globalValues } from "server/express/global";
import {
  attachAutomergeUpgradeHandler,
  authenticateAutomergeUpgrade,
  AuthorizedNetworkAdapter,
} from "server/automerge/authorizedNetworkAdapter";
import { serverLogger } from "utils/logging/serverLogger";

const SERVER_PEER = "storage-server-test" as PeerId;
const VIEWABLE_DOC = "docViewable" as DocumentId;
const VIEW_ONLY_DOC = "docViewOnly" as DocumentId;
const UNKNOWN_DOC = "docUnknown" as DocumentId;

/** missionId 101: editor has view+edit. missionId 102: viewer has view only. */
const DOC_LISTINGS: Record<string, { missionId: number }> = {
  [`automerge:${VIEWABLE_DOC}`]: { missionId: 101 },
  [`automerge:${VIEW_ONLY_DOC}`]: { missionId: 102 },
};

const viewer: AppUser = {
  id: 11,
  username: "VdpViewer",
  permissionList: [{ missionId: 102, permissions: { view: true, edit: false } }],
};

const editor: AppUser = {
  id: 12,
  username: "VdpEditor",
  permissionList: [
    { missionId: 101, permissions: { view: true, edit: true } },
    { missionId: 102, permissions: { view: true, edit: true } },
  ],
};

type MockSocket = WebSocket &
  EventEmitter & {
    readyState: number;
    send: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };

const makeMockSocket = (): MockSocket => {
  const emitter = new EventEmitter();
  const socket = Object.assign(emitter, {
    readyState: WebSocket.OPEN as number,
    isAlive: false,
    send: vi.fn(),
    ping: vi.fn(),
    terminate: vi.fn(() => {
      socket.readyState = WebSocket.CLOSED;
      emitter.emit("close");
    }),
    close: vi.fn((_code?: number) => {
      if (socket.readyState === WebSocket.CLOSED) return;
      socket.readyState = WebSocket.CLOSED;
      emitter.emit("close");
    }),
  });
  return socket as unknown as MockSocket;
};

/** cbor-encoded join message for the given peer id, as automerge-repo sends on connect. */
const joinBytes = (senderId: string): Uint8Array =>
  cbor.encode({
    type: "join",
    senderId: senderId as PeerId,
    peerMetadata: {},
    supportedProtocolVersions: ["1"],
  });

/** The first sync message a peer sends; it announces heads and carries no changes. */
const createEmptySyncMessage = (): Uint8Array => {
  const doc = Automerge.change(Automerge.from({ count: 0 }), (d) => {
    d.count = 1;
  });
  const [, message] = Automerge.generateSyncMessage(doc, Automerge.initSyncState());
  return message!;
};

/**
 * A sync message that carries real changes: produced by replaying the beginning of the sync
 * handshake between two replicas until the change-carrying message is generated.
 */
const createChangedSyncMessage = (): Uint8Array => {
  let aliceDoc = Automerge.change(Automerge.from({ count: 0 }), (d) => {
    d.count = 1;
  });
  let aliceState = Automerge.initSyncState();
  const [aliceStateAfterInitial, initialMessage] = Automerge.generateSyncMessage(
    aliceDoc,
    aliceState
  );
  aliceState = aliceStateAfterInitial;
  let bobDoc = Automerge.init();
  let bobState = Automerge.initSyncState();
  [bobDoc, bobState] = Automerge.receiveSyncMessage(bobDoc, bobState, initialMessage!);
  const [bobStateAfterNeed, needMessage] = Automerge.generateSyncMessage(bobDoc, bobState);
  bobState = bobStateAfterNeed;
  const [aliceDocAfterNeed, aliceStateAfterNeed] = Automerge.receiveSyncMessage(
    aliceDoc,
    aliceState,
    needMessage!
  );
  aliceDoc = aliceDocAfterNeed;
  aliceState = aliceStateAfterNeed;
  const [, changesMessage] = Automerge.generateSyncMessage(aliceDoc, aliceState);
  return changesMessage!;
};

const documentMessageBytes = (
  type: "sync" | "request" | "ephemeral",
  senderId: string,
  documentId: DocumentId,
  data: Uint8Array
): Uint8Array =>
  cbor.encode({
    type,
    senderId: senderId as PeerId,
    targetId: SERVER_PEER,
    documentId,
    data,
    ...(type === "ephemeral" ? { count: 1, sessionId: 1 } : {}),
  });

// The adapter sends an ArrayBuffer (see toArrayBuffer); decode tolerates either.
const decodeSentMessages = (socket: MockSocket) =>
  socket.send.mock.calls.map(
    (call) => cbor.decode(new Uint8Array(call[0] as ArrayBuffer)) as Record<string, unknown>
  );

/** Persisted App_User_db row shape consulted by upgrade authentication. */
type PersistedUserRow = {
  id: number;
  username: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  permissionList: Permission[];
};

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

/** A bare upgrade request carrying the given headers, as seen by the upgrade handler. */
const upgradeRequest = (headers: Record<string, string>): IncomingMessage => {
  const request = new IncomingMessage(new Socket());
  request.url = "/api/automergeSocket/";
  request.headers = headers;
  return request;
};

describe("AuthorizedNetworkAdapter", () => {
  let findOne: ReturnType<typeof vi.fn>;
  /** Mission ids whose catalog row is archived. */
  let archivedInCatalog: Set<number>;
  /** Documents the server repo has loaded, with their archive timestamp. */
  let loadedDocuments: Record<string, { archivedAt: number | null }>;
  let wss: WebSocketServer;
  let adapter: AuthorizedNetworkAdapter;

  const connectSocket = (appUser?: AppUser): MockSocket => {
    const socket = makeMockSocket();
    if (appUser) adapter.authorize(socket, appUser);
    wss.emit("connection", socket);
    return socket;
  };

  const join = async (socket: MockSocket, peerId: string) => {
    adapter.receiveMessage(joinBytes(peerId), socket);
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalled());
    socket.send.mockClear();
  };

  beforeEach(() => {
    archivedInCatalog = new Set();
    loadedDocuments = {};
    findOne = vi.fn(
      async (_model: unknown, where: { automergeUrl?: string; missionId?: number }) => {
        // Catalog lookups query by mission id; listing lookups query by automerge url.
        if (where.missionId !== undefined) {
          return { summary: { archivedAt: archivedInCatalog.has(where.missionId) ? 1 : null } };
        }
        const listing = DOC_LISTINGS[where.automergeUrl ?? ""];
        return listing ? { ...listing } : null;
      }
    );
    globalValues.orm = {
      em: { fork: () => ({ findOne }) },
    } as unknown as GlobalValues["orm"];
    globalValues.automergeRepo = {
      handles: new Proxy(
        {},
        {
          get: (_target, documentId: string) =>
            loadedDocuments[documentId]
              ? { isReady: () => true, doc: () => loadedDocuments[documentId] }
              : undefined,
        }
      ),
    } as unknown as GlobalValues["automergeRepo"];
    wss = new WebSocketServer({ noServer: true });
    adapter = new AuthorizedNetworkAdapter(wss);
    adapter.connect(SERVER_PEER);
  });

  afterEach(() => {
    // Clear the keep-alive interval registered by connect() and shut the server down.
    wss.emit("close");
    wss.close();
  });

  it("closes a socket that connects without an authenticated user", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(); // no authorize() call
    adapter.receiveMessage(joinBytes("peer-no-user"), socket);
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalledTimes(1));
    expect(socket.close).toHaveBeenCalledWith();
    expect(messageSpy).not.toHaveBeenCalled();
  });

  it("sends doc-unavailable and does not forward a message for a document the user cannot view", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    adapter.receiveMessage(
      documentMessageBytes("request", "viewer-peer", VIEWABLE_DOC, createEmptySyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalled());
    expect(messageSpy).not.toHaveBeenCalled();
    expect(socket.close).not.toHaveBeenCalled();
    const docUnavailable = decodeSentMessages(socket).find((m) => m.type === "doc-unavailable");
    expect(docUnavailable).toMatchObject({
      documentId: VIEWABLE_DOC,
      senderId: SERVER_PEER,
      targetId: "viewer-peer",
    });
  });

  it("treats an unknown document id as no permission", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    await join(socket, "editor-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", UNKNOWN_DOC, createEmptySyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalled());
    expect(messageSpy).not.toHaveBeenCalled();
    const docUnavailable = decodeSentMessages(socket).find((m) => m.type === "doc-unavailable");
    expect(docUnavailable).toMatchObject({
      documentId: UNKNOWN_DOC,
      senderId: SERVER_PEER,
      targetId: "editor-peer",
    });
  });

  it("closes a view-only socket that sends a sync message carrying changes", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "viewer-peer", VIEW_ONLY_DOC, createChangedSyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalledWith(1008));
    expect(messageSpy).not.toHaveBeenCalled();
  });

  it("closes a view-only socket that sends a request message carrying changes", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    adapter.receiveMessage(
      documentMessageBytes("request", "viewer-peer", VIEW_ONLY_DOC, createChangedSyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalledWith(1008));
    expect(messageSpy).not.toHaveBeenCalled();
  });

  it("forwards a view-only sync message that carries no changes", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "viewer-peer", VIEW_ONLY_DOC, createEmptySyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(messageSpy).toHaveBeenCalledTimes(1));
    expect(messageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "sync", documentId: VIEW_ONLY_DOC })
    );
    expect(socket.close).not.toHaveBeenCalled();
  });

  it("drops a view-only ephemeral message without closing the socket", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    adapter.receiveMessage(
      documentMessageBytes("ephemeral", "viewer-peer", VIEW_ONLY_DOC, new Uint8Array([1, 2, 3])),
      socket
    );
    // Give the queue a chance to process (listing, then catalog lookup) before asserting nothing
    // was forwarded.
    await vi.waitFor(() => expect(findOne).toHaveBeenCalledTimes(2));
    expect(messageSpy).not.toHaveBeenCalled();
    expect(socket.close).not.toHaveBeenCalled();
  });

  it("forwards a change from a user with edit permission", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    await join(socket, "editor-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEWABLE_DOC, createChangedSyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(messageSpy).toHaveBeenCalledTimes(1));
    expect(messageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "sync", documentId: VIEWABLE_DOC })
    );
    expect(socket.close).not.toHaveBeenCalled();
  });

  it("rejects a join that reuses a peer id bound to a different socket", async () => {
    const first = connectSocket(viewer);
    await join(first, "shared-peer");
    expect(adapter.sockets["shared-peer" as PeerId]).toBe(first);

    const second = connectSocket(editor);
    adapter.receiveMessage(joinBytes("shared-peer"), second);
    await vi.waitFor(() => expect(second.close).toHaveBeenCalledTimes(1));
    expect(second.close).toHaveBeenCalledWith(1008);
    // The original binding is untouched and the new socket never claims the peer id.
    expect(adapter.sockets["shared-peer" as PeerId]).toBe(first);
    expect(first.close).not.toHaveBeenCalled();

    // The bound socket can still sync normally.
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    adapter.receiveMessage(
      documentMessageBytes("sync", "shared-peer", VIEW_ONLY_DOC, createEmptySyncMessage()),
      first
    );
    await vi.waitFor(() => expect(messageSpy).toHaveBeenCalledTimes(1));
  });

  it("drops a pre-join document message without a database lookup", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    // Sent before the socket's peer id is bound to it; not the bound peer of this socket.
    adapter.receiveMessage(
      documentMessageBytes("sync", "never-joined-peer", VIEWABLE_DOC, createEmptySyncMessage()),
      socket
    );
    // The message queue processes messages in order; once the join is handled, the pre-join message has been seen.
    await join(socket, "editor-peer");
    expect(findOne).not.toHaveBeenCalled();
    expect(messageSpy).not.toHaveBeenCalled();
  });

  it("closes a view-only socket with 1011 when the sync data cannot be decoded", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "viewer-peer", VIEW_ONLY_DOC, new Uint8Array([9, 9, 9, 9])),
      socket
    );
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalledWith(1011));
    expect(messageSpy).not.toHaveBeenCalled();
  });

  it("closes every open socket of an edited or deleted user and stops forwarding its changes", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const editorFirstTab = connectSocket(editor);
    const editorSecondTab = connectSocket(editor);
    const viewerTab = connectSocket(viewer);
    await join(editorFirstTab, "editor-peer-1");
    await join(editorSecondTab, "editor-peer-2");
    await join(viewerTab, "viewer-peer");

    expect(adapter.closeSocketsForUsers([editor.id])).toBe(2);
    expect(editorFirstTab.close).toHaveBeenCalledWith(1008);
    expect(editorSecondTab.close).toHaveBeenCalledWith(1008);
    expect(viewerTab.close).not.toHaveBeenCalled();

    // A change sent on the closed socket is dropped.
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer-1", VIEWABLE_DOC, createChangedSyncMessage()),
      editorFirstTab
    );
    // The viewer's socket still syncs; once its message is forwarded, the queue has run.
    adapter.receiveMessage(
      documentMessageBytes("sync", "viewer-peer", VIEW_ONLY_DOC, createEmptySyncMessage()),
      viewerTab
    );
    await vi.waitFor(() => expect(messageSpy).toHaveBeenCalledTimes(1));
    expect(messageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ senderId: "viewer-peer", documentId: VIEW_ONLY_DOC })
    );
    // The closed sockets are no longer tracked.
    expect(adapter.closeSocketsForUsers([editor.id])).toBe(0);
  });

  it("does not forward a change whose socket is closed during the permission lookup", async () => {
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    await join(socket, "editor-peer");
    let releaseLookup: () => void = () => {};
    findOne.mockImplementationOnce(
      (_model: unknown, where: { automergeUrl?: string }) =>
        new Promise((resolve) => {
          releaseLookup = () => resolve({ ...DOC_LISTINGS[where.automergeUrl ?? ""] });
        })
    );
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEWABLE_DOC, createChangedSyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(findOne).toHaveBeenCalledTimes(1));
    expect(adapter.closeSocketsForUsers([editor.id])).toBe(1);
    releaseLookup();
    // Let the queued message finish processing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messageSpy).not.toHaveBeenCalled();
  });

  it("hits the database only once per socket per document while the document is loaded", async () => {
    loadedDocuments[VIEW_ONLY_DOC] = { archivedAt: null };
    const socket = connectSocket(viewer);
    await join(socket, "viewer-peer");
    for (const type of ["sync", "sync", "request"] as const) {
      adapter.receiveMessage(
        documentMessageBytes(type, "viewer-peer", VIEW_ONLY_DOC, createEmptySyncMessage()),
        socket
      );
    }
    await vi.waitFor(() => expect(findOne).toHaveBeenCalledTimes(1));
    expect(findOne).toHaveBeenCalledTimes(1);
  });

  it("refuses an archived mission's document from the catalog when the document is not loaded", async () => {
    archivedInCatalog.add(101);
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    await join(socket, "editor-peer");
    adapter.receiveMessage(
      documentMessageBytes("request", "editor-peer", VIEWABLE_DOC, createEmptySyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalled());
    expect(messageSpy).not.toHaveBeenCalled();
    expect(socket.close).not.toHaveBeenCalled();
    expect(decodeSentMessages(socket).find((m) => m.type === "doc-unavailable")).toMatchObject({
      documentId: VIEWABLE_DOC,
      targetId: "editor-peer",
    });
  });

  it("reads the archive status from a loaded document instead of the catalog", async () => {
    // The catalog lags the document while an archive or unarchive is being saved.
    archivedInCatalog.add(102);
    loadedDocuments[VIEW_ONLY_DOC] = { archivedAt: null };
    loadedDocuments[VIEWABLE_DOC] = { archivedAt: 1 };
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    await join(socket, "editor-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEWABLE_DOC, createEmptySyncMessage()),
      socket
    );
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEW_ONLY_DOC, createEmptySyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(messageSpy).toHaveBeenCalledTimes(1));
    expect(messageSpy).toHaveBeenCalledWith(expect.objectContaining({ documentId: VIEW_ONLY_DOC }));
    expect(decodeSentMessages(socket).find((m) => m.type === "doc-unavailable")).toMatchObject({
      documentId: VIEWABLE_DOC,
    });
  });

  it("refuses read messages and closes sockets pushing changes once the document is archived", async () => {
    loadedDocuments[VIEWABLE_DOC] = { archivedAt: null };
    const messageSpy = vi.fn();
    adapter.on("message", messageSpy);
    const socket = connectSocket(editor);
    await join(socket, "editor-peer");
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEWABLE_DOC, createChangedSyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(messageSpy).toHaveBeenCalledTimes(1));

    loadedDocuments[VIEWABLE_DOC] = { archivedAt: 1 };
    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEWABLE_DOC, createEmptySyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalled());
    expect(messageSpy).toHaveBeenCalledTimes(1);
    expect(socket.close).not.toHaveBeenCalled();
    expect(decodeSentMessages(socket).find((m) => m.type === "doc-unavailable")).toMatchObject({
      documentId: VIEWABLE_DOC,
    });

    adapter.receiveMessage(
      documentMessageBytes("sync", "editor-peer", VIEWABLE_DOC, createChangedSyncMessage()),
      socket
    );
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalledWith(1008, "Mission archived"));
    expect(messageSpy).toHaveBeenCalledTimes(1);
  });
});

describe("authenticateAutomergeUpgrade", () => {
  let findOne: ReturnType<typeof vi.fn>;
  let userRows: Record<number, PersistedUserRow>;

  beforeEach(() => {
    userRows = {};
    findOne = vi.fn(async (_model: unknown, where: { id?: number }) => {
      const row = where.id !== undefined ? userRows[where.id] : undefined;
      return row ? { ...row } : null;
    });
    globalValues.orm = {
      em: { fork: () => ({ findOne }) },
    } as unknown as GlobalValues["orm"];
  });

  it("returns null without a session cookie", async () => {
    expect(await authenticateAutomergeUpgrade(upgradeRequest({}))).toBeNull();
  });

  it("returns null for a forged unsigned cookie claiming super admin", async () => {
    const forged = `aegis-session=${Buffer.from(
      JSON.stringify({
        appUser: {
          id: 1,
          username: "forged-super-admin",
          isSuperAdmin: true,
          permissionList: [{ missionId: 101, permissions: { view: true, edit: true } }],
        },
      })
    ).toString("base64")}`;
    expect(await authenticateAutomergeUpgrade(upgradeRequest({ cookie: forged }))).toBeNull();
  });

  it("returns null for an invalid signature cookie without throwing", async () => {
    const forged = Buffer.from(
      JSON.stringify({ appUser: { id: 1, username: "forged-super-admin", isSuperAdmin: true } })
    ).toString("base64");
    expect(
      await authenticateAutomergeUpgrade(
        upgradeRequest({ cookie: `aegis-session=${forged}; aegis-session.sig=invalid` })
      )
    ).toBeNull();
  });

  it("returns null for a validly signed session whose user no longer exists", async () => {
    const cookie = await signedSessionCookies({
      id: 999,
      username: "deleted-user",
      isSuperAdmin: true,
      permissionList: [{ missionId: 101, permissions: { view: true, edit: true } }],
    });
    expect(await authenticateAutomergeUpgrade(upgradeRequest({ cookie }))).toBeNull();
    expect(findOne).toHaveBeenCalledTimes(1);
  });

  it("returns a snapshot with the persisted permission list, not the cookie's", async () => {
    const persistedPermissionList: Permission[] = [
      { missionId: 102, permissions: { view: true, edit: false } },
    ];
    userRows[42] = {
      id: 42,
      username: "persisted-user",
      isAdmin: false,
      isSuperAdmin: false,
      permissionList: persistedPermissionList,
    };
    const cookie = await signedSessionCookies({
      id: 42,
      username: "cookie-user",
      isAdmin: true,
      isSuperAdmin: true,
      permissionList: [{ missionId: 101, permissions: { view: true, edit: true } }],
    });
    expect(await authenticateAutomergeUpgrade(upgradeRequest({ cookie }))).toEqual({
      id: 42,
      username: "persisted-user",
      isAdmin: false,
      isSuperAdmin: false,
      permissionList: persistedPermissionList,
    });
  });

  it("returns null for an EMSS token header without a session cookie", async () => {
    const originalEmssToken = process.env.EMSS_TOKEN;
    process.env.EMSS_TOKEN = "test-emss-token";
    try {
      expect(
        await authenticateAutomergeUpgrade(upgradeRequest({ "emss-token": "test-emss-token" }))
      ).toBeNull();
    } finally {
      if (originalEmssToken === undefined) delete process.env.EMSS_TOKEN;
      else process.env.EMSS_TOKEN = originalEmssToken;
    }
  });
});

describe("attachAutomergeUpgradeHandler", () => {
  const SERVER_EPOCH = "test-server-epoch";
  let userRows: Record<number, PersistedUserRow>;
  let findOneImpl: (where: { id?: number }) => Promise<PersistedUserRow | null>;
  let baseUrl: string;
  let wsUrl: string;
  let adapter: AuthorizedNetworkAdapter;
  let httpServer: HttpServer;
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const created = createHttpServerWithSocketIo((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    httpServer = created.server;
    const wss = new WebSocketServer({ noServer: true });
    adapter = new AuthorizedNetworkAdapter(wss);
    adapter.connect(SERVER_PEER);
    attachAutomergeUpgradeHandler(httpServer, wss, adapter, SERVER_EPOCH);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/api/automergeSocket/?serverEpochUuid=${SERVER_EPOCH}`;
    closeServer = async () => {
      wss.emit("close");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => created.socketio.close(() => resolve()));
    };
  });

  beforeEach(() => {
    userRows = {
      1: {
        id: 1,
        username: "root",
        isAdmin: true,
        isSuperAdmin: true,
        permissionList: [],
      },
    };
    findOneImpl = async (where: { id?: number }) => {
      const row = where.id !== undefined ? userRows[where.id] : undefined;
      return row ? { ...row } : null;
    };
    globalValues.orm = {
      em: {
        fork: () => ({
          findOne: (_model: unknown, where: { id?: number }) => findOneImpl(where),
        }),
      },
    } as unknown as GlobalValues["orm"];
  });

  afterAll(async () => {
    await closeServer();
  });

  /** Connects to the Automerge WebSocket endpoint and returns the HTTP refusal status or 101 on open. */
  const attemptUpgrade = (cookie?: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl, cookie ? { headers: { cookie } } : undefined);
      const timeout = setTimeout(() => {
        socket.terminate();
        reject(new Error("Upgrade was neither accepted nor refused"));
      }, 5000);
      socket.on("open", () => {
        clearTimeout(timeout);
        socket.close();
        resolve(101);
      });
      socket.on("unexpected-response", (_request, response) => {
        clearTimeout(timeout);
        response.resume();
        socket.terminate();
        resolve(response.statusCode ?? 0);
      });
      socket.on("error", () => undefined);
    });

  const forgedSuperAdminSession = Buffer.from(
    JSON.stringify({ appUser: { id: 1, username: "root", isSuperAdmin: true } })
  ).toString("base64");

  it.each([
    ["a forged super-admin payload", forgedSuperAdminSession],
    ["an empty payload", "e30="],
  ])(
    "returns a clean 401 for %s with an invalid signature and keeps serving HTTP requests",
    async (_, sessionValue) => {
      const loggedErrors = vi.spyOn(serverLogger, "error");
      try {
        const status = await attemptUpgrade(
          `aegis-session=${sessionValue}; aegis-session.sig=invalid`
        );
        expect(status).toBe(401);
        expect(loggedErrors).not.toHaveBeenCalled();

        const healthResponse = await fetch(`${baseUrl}/health`);
        expect(healthResponse.status).toBe(200);
        expect(await healthResponse.json()).toEqual({ status: "ok" });
      } finally {
        loggedErrors.mockRestore();
      }
    }
  );

  it("accepts a validly signed session for a persisted user", async () => {
    const cookie = await signedSessionCookies({ id: 1, username: "root", isSuperAdmin: true });
    expect(await attemptUpgrade(cookie)).toBe(101);
  });

  it("survives an async authentication lookup slower than Engine.IO's 1s default timeout", async () => {
    const cookie = await signedSessionCookies({ id: 1, username: "root", isSuperAdmin: true });
    findOneImpl = async (where) => {
      await new Promise((resolve) => setTimeout(resolve, 1150));
      const row = where.id !== undefined ? userRows[where.id] : undefined;
      return row ? { ...row } : null;
    };
    expect(await attemptUpgrade(cookie)).toBe(101);
  });

  it("handles a socket error during async authentication without crashing the server", async () => {
    const cookie = await signedSessionCookies({ id: 1, username: "root", isSuperAdmin: true });
    let releaseLookup: () => void = () => {};
    let lookupStartedResolve: () => void = () => {};
    const lookupStarted = new Promise<void>((resolve) => {
      lookupStartedResolve = resolve;
    });
    findOneImpl = () =>
      new Promise((resolve) => {
        lookupStartedResolve();
        releaseLookup = () => resolve({ ...userRows[1] });
      });

    const fakeSocket = Object.assign(new EventEmitter(), {
      destroyed: false,
      writable: true,
      remoteAddress: "127.0.0.1",
      write: vi.fn(),
      destroy() {
        this.destroyed = true;
        this.writable = false;
      },
    });
    const fakeRequest = new IncomingMessage(fakeSocket as unknown as Socket);
    fakeRequest.url = `/api/automergeSocket/?serverEpochUuid=${SERVER_EPOCH}`;
    fakeRequest.headers = { cookie };

    httpServer.emit("upgrade", fakeRequest, fakeSocket, Buffer.alloc(0));
    await lookupStarted;
    // Emitting an error on the raw socket while auth awaits Postgres must not throw uncaught.
    expect(() => fakeSocket.emit("error", new Error("ECONNRESET"))).not.toThrow();
    expect(fakeSocket.destroyed).toBe(true);
    releaseLookup();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const healthResponse = await fetch(`${baseUrl}/health`);
    expect(healthResponse.status).toBe(200);
  });

  it("closes an in-flight upgrade with 1008 when closeSocketsForUsers runs during auth", async () => {
    const cookie = await signedSessionCookies({ id: 1, username: "root", isSuperAdmin: true });
    let releaseLookup: () => void = () => {};
    let lookupStartedResolve: () => void = () => {};
    const lookupStarted = new Promise<void>((resolve) => {
      lookupStartedResolve = resolve;
    });
    findOneImpl = () =>
      new Promise((resolve) => {
        lookupStartedResolve();
        releaseLookup = () => resolve({ ...userRows[1] });
      });

    const ws = new WebSocket(wsUrl, { headers: { cookie } });
    const closeCode = new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => {
        ws.terminate();
        reject(new Error("Expected socket to close with 1008"));
      }, 5000);
      ws.on("close", (code) => {
        clearTimeout(timeout);
        resolve(code);
      });
      ws.on("error", () => undefined);
    });

    await lookupStarted;
    adapter.closeSocketsForUsers([1]);
    releaseLookup();

    expect(await closeCode).toBe(1008);
  });
});
