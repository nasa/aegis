import { globalValues } from "server/express/global";
import { v4 as uuidv4 } from "uuid";

// ── Mocks ────────────────────────────────────────────────────────────────────

/** vi.hoisted ensures these are available when vi.mock factories run (hoisted to top) */
const {
  mockAddMaestroDocListenerForMission,
  mockBuildAegisSliceForMaestro,
  mockOpUpdateMdau,
  mockGetAutomergeDocListing,
  mockGetAutomergeMissions,
} = vi.hoisted(() => ({
  mockAddMaestroDocListenerForMission: vi.fn().mockResolvedValue(undefined),
  mockBuildAegisSliceForMaestro: vi.fn(),
  mockOpUpdateMdau: vi.fn(),
  mockGetAutomergeDocListing: vi.fn(),
  mockGetAutomergeMissions: vi.fn(),
}));

// Mock addMaestroDocListenerForMission to avoid DB calls from automerge doc listing
vi.mock("server/maestro/v2/sockets-maestro-emitters", async () => {
  const actual = await vi.importActual("server/maestro/v2/sockets-maestro-emitters");
  return {
    ...actual,
    addMaestroDocListenerForMission: mockAddMaestroDocListenerForMission,
  };
});

// Mock opUpdateMdau from its actual source module,
// since sockets-maestro.ts imports it directly from there
vi.mock("server/maestro/v2/operations/op-mdau", async () => {
  const actual = await vi.importActual("server/maestro/v2/operations/op-mdau");
  return { ...actual, opUpdateMdau: mockOpUpdateMdau };
});

// Mock buildAegisSliceForMaestro from its actual source module,
// since sockets-maestro.ts imports it directly from there
vi.mock("server/maestro/v2/buildAegisSlice", async () => {
  const actual = await vi.importActual("server/maestro/v2/buildAegisSlice");
  return { ...actual, buildAegisSliceForMaestro: mockBuildAegisSliceForMaestro };
});

vi.mock("utils/permissions", () => ({
  emssTokenIsValid: vi.fn().mockReturnValue(true),
}));

vi.mock("server/express/routes/docListing", () => ({
  getAutomergeDocListing: mockGetAutomergeDocListing,
}));

vi.mock(import("server/automerge/missionCatalog"), async (importOriginal) => ({
  ...(await importOriginal()),
  missionIsArchivedInCatalog: vi.fn().mockResolvedValue(false),
}));

vi.mock("server/express/routes/missionAutomerge", async () => {
  const actual = await vi.importActual("server/express/routes/missionAutomerge");
  return { ...actual, getAutomergeMissions: mockGetAutomergeMissions };
});

// Make RequestContext.create a pass-through so we don't need a real ORM in these unit tests
vi.mock("@mikro-orm/postgresql", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...(actual as object),
    RequestContext: {
      create: vi.fn().mockImplementation((_em: unknown, fn: () => unknown) => fn()),
    },
  };
});

import { getMaestroSocketRoomName } from "server/maestro/v2/sockets-maestro";
import { emssTokenIsValid } from "utils/permissions";
import { serverLogger } from "utils/logging/serverLogger";
import { generateBlankEVA } from "store/storeUtils/eva";
import { generateBlankStation } from "store/storeUtils/station";
import { generateBlankTraverse } from "store/storeUtils/traverse";
import { generateBlankAction } from "store/storeUtils/action";
import { generateBlankRex } from "store/storeUtils/rex";
import type { AegisSlice } from "server/maestro/v2/types/aegisSlice";
import type { MaestroVisitor } from "server/maestro/v2/types/socketioMaestro";
import type { MDAU } from "server/maestro/v2/types/mdau";

// ── Helpers ──────────────────────────────────────────────────────────────────

const MISSION_ID = 9999;

/**
 * Shared mutable EVA registry backing the mission doc handle registered for MISSION_ID.
 * Tests populate this with { [evaUuid]: { uuid } } entries before calling handlers.
 */
let evaRegistry: Record<string, { uuid: string }> = {};

const createMockMaestroNamespace = () => {
  const rooms = new Map<string, Set<string>>();
  const emitFn = vi.fn();
  return {
    adapter: { rooms },
    to: vi.fn(() => ({ emit: emitFn })),
    _emit: emitFn,
    _rooms: rooms,
    use: vi.fn(),
    on: vi.fn(),
  };
};

// ── Setup / Teardown ─────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  // Re-apply mock implementations after clearAllMocks so module-level mocks still resolve
  mockAddMaestroDocListenerForMission.mockResolvedValue(undefined);
  mockOpUpdateMdau.mockReturnValue(undefined);
  // Provide automerge infrastructure mocks globally so the real addMaestroDocListenerForMission
  // won't throw if it is called (circular dep between sockets-maestro and sockets-maestro-emitters
  // can cause the vi.mock factory not to intercept it in sockets-maestro.ts).
  const defaultDocHandle = {
    whenReady: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    off: vi.fn(),
  };
  globalValues.automergeRepo = { find: vi.fn().mockResolvedValue(defaultDocHandle) } as never;
  mockGetAutomergeDocListing.mockResolvedValue([{ automergeUrl: "automerge://default-url" }]);
  // getEverything wraps its work in RequestContext.create(globalValues.orm.em, ...),
  // which is mocked as a pass-through, so only a stub em is required here.
  globalValues.orm = { em: { fork: vi.fn() } } as never;
  globalValues.maestroV2.evaSubscriptions = new Map();
  globalValues.maestroV2.socketio = null;
  globalValues.maestroV2.docListeners = new Map();
  globalValues.maestroV2.visitorData = {};
  globalValues.maestroV2.docHandles = new Map();
  // Register a doc handle for MISSION_ID whose document exposes the shared mutable
  // eva registry. subscribeToEva resolves evas from this handle, so tests populate
  // evaRegistry before calling the handler.
  evaRegistry = {};
  globalValues.maestroV2.docHandles.set(MISSION_ID, {
    doc: vi.fn(() => ({ evas: evaRegistry, rexes: {} })),
  } as never);
  mockGetAutomergeMissions.mockImplementation(() =>
    Promise.resolve([{ evas: evaRegistry, rexes: {} }])
  );
});

// ─── setupMaestroNamespace socket handlers ───────────────────────────────────

describe("maestro namespace socket handlers", () => {
  let mockSocket: {
    join: ReturnType<typeof vi.fn>;
    leave: ReturnType<typeof vi.fn>;
    id: string;
    recovered: boolean;
    handshake: {
      auth: { token: string };
      address: string;
      headers: Record<string, string>;
    };
    on: ReturnType<typeof vi.fn>;
    _handlers: Record<string, (...args: unknown[]) => void>;
  };
  let mockMaestroNamespace: ReturnType<typeof createMockMaestroNamespace>;
  let connectionHandler: (socket: typeof mockSocket) => void;

  beforeEach(async () => {
    // Reset globals
    globalValues.maestroV2.evaSubscriptions = new Map();
    globalValues.maestroV2.socketio = null;
    globalValues.maestroV2.docListeners = new Map();
    globalValues.maestroV2.visitorData = {};

    mockSocket = {
      join: vi.fn(),
      leave: vi.fn(),
      id: `socket-${uuidv4()}`,
      recovered: false,
      handshake: {
        auth: { token: "validToken" },
        address: "127.0.0.1",
        headers: { "user-agent": "vitest-maestro-client" },
      },
      on: vi.fn(),
      _handlers: {},
    };
    // Capture handlers registered via socket.on
    mockSocket.on.mockImplementation((event: string, handler: (...args: unknown[]) => void) => {
      mockSocket._handlers[event] = handler;
    });

    mockMaestroNamespace = createMockMaestroNamespace();

    // Capture connection handler
    mockMaestroNamespace.on.mockImplementation(
      (event: string, handler: (socket: typeof mockSocket) => void) => {
        if (event === "connection") {
          connectionHandler = handler;
        }
      }
    );

    // Mock the main io.of() to return our mock namespace
    const mockIo = {
      of: vi.fn(() => mockMaestroNamespace),
      sockets: { adapter: { rooms: new Map() } },
      to: vi.fn(() => ({ emit: vi.fn() })),
    };
    globalValues.socketio = mockIo as never;

    // Import setupMaestroNamespace fresh
    const { setupMaestroNamespace } = await import("server/maestro/v2/sockets-maestro");
    setupMaestroNamespace(mockIo as never);

    // Invoke connection handler with our mock socket
    connectionHandler(mockSocket);
  });

  describe("missionJoin", () => {
    it("joins the correct room and tracks the visitor", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };

      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      expect(mockSocket.join).toHaveBeenCalledWith(getMaestroSocketRoomName(MISSION_ID));
      const visitors = globalValues.maestroV2.visitorData[MISSION_ID];
      expect(visitors).toHaveLength(1);
      expect(visitors[0].socketId).toBe(mockSocket.id);
    });

    it("replaces existing visitor with same socketId on rejoin", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };

      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);
      mockSocket._handlers["missionJoin"](MISSION_ID, {
        ...visitor,
        name: "Vitest TestMaestro Updated",
      });

      const visitors = globalValues.maestroV2.visitorData[MISSION_ID];
      expect(visitors).toHaveLength(1);
      expect(visitors[0].name).toBe("Vitest TestMaestro Updated");
    });

    it("does nothing when missionId is invalid", async () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };

      mockSocket._handlers["missionJoin"](null, visitor);

      expect(mockSocket.join).not.toHaveBeenCalledWith(getMaestroSocketRoomName(null));
    });

    it("calls the callback with a success response when the join succeeds", async () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      const callback = vi.fn();

      await mockSocket._handlers["missionJoin"](MISSION_ID, visitor, callback);

      expect(callback).toHaveBeenCalledWith({
        status: "success",
        message: expect.any(String),
      });
    });

    it("calls the callback with an error response when missionId is invalid", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      const callback = vi.fn();

      mockSocket._handlers["missionJoin"](null, visitor, callback);

      expect(callback).toHaveBeenCalledWith({
        status: "error",
        message: expect.any(String),
      });
    });

    it("does not throw when no callback is provided", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };

      expect(() => mockSocket._handlers["missionJoin"](MISSION_ID, visitor)).not.toThrow();
    });
  });

  describe("subscribeToEva", () => {
    it("adds EVA uuid to evaSubscriptions for the mission", async () => {
      const evaUuid = uuidv4();
      evaRegistry[evaUuid] = { uuid: evaUuid };
      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid);

      const subs = globalValues.maestroV2.evaSubscriptions.get(MISSION_ID);
      expect(subs).toContain(evaUuid);
    });

    it("does not duplicate EVA uuid on repeated subscribe", async () => {
      const evaUuid = uuidv4();
      evaRegistry[evaUuid] = { uuid: evaUuid };
      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid);
      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid);

      const subs = globalValues.maestroV2.evaSubscriptions.get(MISSION_ID);
      expect(subs.filter((u: string) => u === evaUuid)).toHaveLength(1);
    });

    it("supports multiple EVA subscriptions for the same mission", async () => {
      const evaUuid1 = uuidv4();
      const evaUuid2 = uuidv4();
      evaRegistry[evaUuid1] = { uuid: evaUuid1 };
      evaRegistry[evaUuid2] = { uuid: evaUuid2 };
      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid1);
      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid2);

      const subs = globalValues.maestroV2.evaSubscriptions.get(MISSION_ID);
      expect(subs).toHaveLength(2);
      expect(subs).toContain(evaUuid1);
      expect(subs).toContain(evaUuid2);
    });

    it("calls the callback with a success response when the eva is found", async () => {
      const evaUuid = uuidv4();
      evaRegistry[evaUuid] = { uuid: evaUuid };
      const callback = vi.fn();

      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid, callback);

      expect(callback).toHaveBeenCalledWith({ status: "success" });
    });

    it("calls the callback with an error response when the eva cannot be resolved", async () => {
      const evaUuid = uuidv4();
      // Not added to evaRegistry, so the existence check fails
      const callback = vi.fn();

      await mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid, callback);

      expect(callback).toHaveBeenCalledWith({
        status: "error",
        message: expect.any(String),
      });
      const subs = globalValues.maestroV2.evaSubscriptions.get(MISSION_ID);
      expect(subs ?? []).not.toContain(evaUuid);
    });

    it("does not throw when no callback is provided", async () => {
      const evaUuid = uuidv4();
      evaRegistry[evaUuid] = { uuid: evaUuid };

      await expect(
        mockSocket._handlers["subscribeToEva"](MISSION_ID, evaUuid)
      ).resolves.not.toThrow();
    });
  });

  describe("unsubscribeToEva", () => {
    it("removes the EVA uuid from subscriptions", () => {
      const evaUuid = uuidv4();
      evaRegistry[evaUuid] = { uuid: evaUuid };
      globalValues.maestroV2.evaSubscriptions.set(MISSION_ID, [evaUuid]);

      mockSocket._handlers["unsubscribeToEva"](MISSION_ID, evaUuid);

      const subs = globalValues.maestroV2.evaSubscriptions.get(MISSION_ID);
      expect(subs).toBeUndefined();
    });

    it("deletes the mission entry when last subscription is removed", () => {
      const evaUuid = uuidv4();
      evaRegistry[evaUuid] = { uuid: evaUuid };
      globalValues.maestroV2.evaSubscriptions.set(MISSION_ID, [evaUuid]);

      mockSocket._handlers["unsubscribeToEva"](MISSION_ID, evaUuid);

      expect(globalValues.maestroV2.evaSubscriptions.has(MISSION_ID)).toBe(false);
    });

    it("only removes the specified EVA when multiple are subscribed", () => {
      const evaUuid1 = uuidv4();
      const evaUuid2 = uuidv4();
      evaRegistry[evaUuid1] = { uuid: evaUuid1 };
      evaRegistry[evaUuid2] = { uuid: evaUuid2 };
      globalValues.maestroV2.evaSubscriptions.set(MISSION_ID, [evaUuid1, evaUuid2]);

      mockSocket._handlers["unsubscribeToEva"](MISSION_ID, evaUuid1);

      const subs = globalValues.maestroV2.evaSubscriptions.get(MISSION_ID);
      expect(subs).not.toContain(evaUuid1);
      expect(subs).toContain(evaUuid2);
      expect(subs).toHaveLength(1);
    });

    it("does nothing when there are no subscriptions for the mission", () => {
      expect(() => mockSocket._handlers["unsubscribeToEva"](MISSION_ID, uuidv4())).not.toThrow();
    });
  });

  describe("missionLeave", () => {
    it("calls socket.leave with the correct room name", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      mockSocket._handlers["missionLeave"](MISSION_ID);

      expect(mockSocket.leave).toHaveBeenCalledWith(getMaestroSocketRoomName(MISSION_ID));
    });

    it("removes the visitor from maestroVisitors", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      mockSocket._handlers["missionLeave"](MISSION_ID);

      // Entry is deleted (not left as empty array) so subsequent disconnects
      // don't re-trigger cleanupMaestro on a stale empty entry.
      expect(globalValues.maestroV2.visitorData[MISSION_ID]).toBeUndefined();
    });

    it("calls removeMaestroDocListener when room becomes empty on missionLeave", () => {
      const removeListenerFn = vi.fn();
      globalValues.maestroV2.docListeners.set(MISSION_ID, removeListenerFn);

      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      mockSocket._handlers["missionLeave"](MISSION_ID);

      expect(removeListenerFn).toHaveBeenCalled();
      expect(globalValues.maestroV2.docListeners.has(MISSION_ID)).toBe(false);
    });

    it("does NOT call removeMaestroDocListener when other visitors remain in the room", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      // Add a second visitor manually so the room is not empty after leave
      const otherVisitor: MaestroVisitor = {
        socketId: "other-socket-id",
        name: "Vitest OtherMaestro",
        connectedAt: Date.now(),
      };
      globalValues.maestroV2.visitorData[MISSION_ID].push(otherVisitor);

      const removeListenerFn = vi.fn();
      globalValues.maestroV2.docListeners.set(MISSION_ID, removeListenerFn);

      mockSocket._handlers["missionLeave"](MISSION_ID);

      expect(removeListenerFn).not.toHaveBeenCalled();
      expect(globalValues.maestroV2.visitorData[MISSION_ID]).toHaveLength(1);
      expect(globalValues.maestroV2.visitorData[MISSION_ID][0].socketId).toBe("other-socket-id");
    });

    it("emits inspectorUpdate after the visitor leaves", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      const emitFn = vi.fn();
      (globalValues.socketio as never as { to: ReturnType<typeof vi.fn> }).to = vi.fn(() => ({
        emit: emitFn,
      }));

      mockSocket._handlers["missionLeave"](MISSION_ID);

      expect(globalValues.socketio.to).toHaveBeenCalledWith("inspector");
      expect(emitFn).toHaveBeenCalledWith("inspectorUpdate", globalValues.serverSocketStatus);
    });

    it("does nothing when maestroVisitors has no entry for the room", () => {
      // missionLeave for a mission that was never joined — should not throw
      expect(() => {
        mockSocket._handlers["missionLeave"](MISSION_ID);
      }).not.toThrow();
    });
  });

  describe("disconnect", () => {
    it("removes the socket from maestroVisitors", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      // Verify visitor is tracked
      expect(globalValues.maestroV2.visitorData[MISSION_ID]).toHaveLength(1);

      // Disconnect
      mockSocket._handlers["disconnect"]();

      // Entry is deleted (not left as empty array) so subsequent disconnects
      // don't re-trigger cleanupMaestro on a stale empty entry.
      expect(globalValues.maestroV2.visitorData[MISSION_ID]).toBeUndefined();
    });

    it("calls removeMaestroDocListener when room becomes empty on disconnect", () => {
      // Simulate a doc listener exists for this mission
      const removeListenerFn = vi.fn();
      globalValues.maestroV2.docListeners.set(MISSION_ID, removeListenerFn);

      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      // Disconnect — room becomes empty
      mockSocket._handlers["disconnect"]();

      expect(removeListenerFn).toHaveBeenCalled();
      expect(globalValues.maestroV2.docListeners.has(MISSION_ID)).toBe(false);
    });

    it("does NOT call removeMaestroDocListener when other visitors remain in the room", () => {
      const visitor: MaestroVisitor = {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      };
      mockSocket._handlers["missionJoin"](MISSION_ID, visitor);

      // Add a second visitor manually so the room is not empty after disconnect
      const otherVisitor: MaestroVisitor = {
        socketId: "other-socket-id",
        name: "Vitest OtherMaestro",
        connectedAt: Date.now(),
      };
      globalValues.maestroV2.visitorData[MISSION_ID].push(otherVisitor);

      // Simulate a doc listener
      const removeListenerFn = vi.fn();
      globalValues.maestroV2.docListeners.set(MISSION_ID, removeListenerFn);

      // Disconnect — room still has otherVisitor
      mockSocket._handlers["disconnect"]();

      expect(removeListenerFn).not.toHaveBeenCalled();
      expect(globalValues.maestroV2.visitorData[MISSION_ID]).toHaveLength(1);
      expect(globalValues.maestroV2.visitorData[MISSION_ID][0].socketId).toBe("other-socket-id");
    });

    it("logs an info entry with the maestro name and missions for a client-initiated disconnect", () => {
      const infoSpy = vi.spyOn(serverLogger, "info").mockImplementation(() => {});
      mockSocket._handlers["missionJoin"](MISSION_ID, {
        socketId: mockSocket.id,
        name: "Vitest TestMaestro",
        connectedAt: Date.now(),
      });

      mockSocket._handlers["disconnect"]("client namespace disconnect");

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "socket-maestro-v2:disconnect:maestroClientDisconnectedIntentionally",
          socketId: mockSocket.id,
          maestroName: "Vitest TestMaestro",
          joinedMissionIds: [MISSION_ID],
          disconnectReason: "client namespace disconnect",
        })
      );
      infoSpy.mockRestore();
    });

    it("logs a warning with the error message when the connection is lost", () => {
      const warningSpy = vi.spyOn(serverLogger, "warning").mockImplementation(() => {});

      mockSocket._handlers["disconnect"]("transport error", new Error("socket hang up"));

      expect(warningSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "socket-maestro-v2:disconnect:maestroClientConnectionLostUnexpectedly",
          maestroName: "unknown",
          joinedMissionIds: [],
          disconnectReason: "transport error",
          disconnectDescription: "socket hang up",
        })
      );
      warningSpy.mockRestore();
    });
  });

  describe("connection", () => {
    it("logs a new session when the connection state was not recovered", () => {
      const infoSpy = vi.spyOn(serverLogger, "info").mockImplementation(() => {});

      connectionHandler(mockSocket);

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "socket-maestro-v2:connection:maestroClientConnectedOrReconnected",
          socketId: mockSocket.id,
          connectionStateRecovered: false,
          remoteAddress: "127.0.0.1",
          userAgent: "vitest-maestro-client",
        })
      );
      infoSpy.mockRestore();
    });

    it("logs a recovered session when Socket.IO restored the previous connection state", () => {
      const infoSpy = vi.spyOn(serverLogger, "info").mockImplementation(() => {});

      connectionHandler({ ...mockSocket, recovered: true });

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "socket-maestro-v2:connection:maestroClientConnectedOrReconnected",
          connectionStateRecovered: true,
          logValue: "Maestro client reconnected and its previous session was recovered",
        })
      );
      infoSpy.mockRestore();
    });
  });

  // ─── Auth middleware ───────────────────────────────────────────────────────

  describe("auth middleware", () => {
    it("allows connection when token is valid", () => {
      const middleware = mockMaestroNamespace.use.mock.calls[0][0];
      const socket = { handshake: { auth: { token: "validToken" } } };
      const next = vi.fn();
      vi.mocked(emssTokenIsValid).mockReturnValue(true);
      middleware(socket, next);
      expect(next).toHaveBeenCalledWith();
    });

    it("rejects connection when token is invalid", () => {
      const middleware = mockMaestroNamespace.use.mock.calls[0][0];
      const socket = { handshake: { auth: { token: "badToken" } } };
      const next = vi.fn();
      vi.mocked(emssTokenIsValid).mockReturnValue(false);
      middleware(socket, next);
      expect(next).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  // ─── getEverything ──────────────────────────────────────────────────────────

  describe("getEverything", () => {
    it("returns error for null missionId", async () => {
      const callback = vi.fn();
      await mockSocket._handlers["getEverything"](null, callback);
      expect(callback).toHaveBeenCalledWith({ status: "error", message: "Invalid mission ID" });
    });

    it("returns error for NaN missionId", async () => {
      const callback = vi.fn();
      await mockSocket._handlers["getEverything"](NaN, callback);
      expect(callback).toHaveBeenCalledWith({ status: "error", message: "Invalid mission ID" });
    });

    it("calls callback with success when data is retrieved", async () => {
      const aegisSlice = { aegisMissions: {}, aegisEvas: {} } as AegisSlice.AegisSlice;
      mockBuildAegisSliceForMaestro.mockResolvedValue(aegisSlice);
      const callback = vi.fn();
      await mockSocket._handlers["getEverything"](MISSION_ID, callback);
      expect(mockBuildAegisSliceForMaestro).toHaveBeenCalledWith(MISSION_ID);
      expect(callback).toHaveBeenCalledWith({
        status: "success",
        message: "Everything retrieved",
        data: aegisSlice,
      });
    });

    it("calls callback with error when retrieval fails", async () => {
      mockBuildAegisSliceForMaestro.mockRejectedValue(new Error("build error"));
      const callback = vi.fn();
      await mockSocket._handlers["getEverything"](MISSION_ID, callback);
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "error",
          message: expect.stringContaining("build error"),
        })
      );
    });
  });

  // ─── sendMDAU ─────────────────────────────────────────────────────────────

  describe("sendMDAU", () => {
    // An isolated doc handle registered for MISSION_ID. The sendMDAU tests
    // need valid referenced mission entities as well as the action definitions
    // and mission priorities used by their full payloads.
    const stationUuid9 = "station-uuid-9";
    const stationUuid1 = "station-uuid-1";
    const traverseUuid1 = "traverse-uuid-1";
    const evaUuid1 = "eva-uuid-1";
    const actionUuid1 = "action-uuid-1";
    const rexUuid1 = "rex-uuid-1";
    const sendMdauMission = {
      actionDefinitions: {
        verbs: { "verb-1": { name: "Collect", abbr: "COL" } },
        nouns: { "noun-1": { name: "Regolith", abbr: "REG" } },
        adjectives: { "adj-1": { name: "Shadowed", abbr: "SHD" } },
      },
      missionPriorities: {
        "priority-1": { trace: "SIMD-0005.1", category: "Vitest Category" },
      },
      stations: {
        [stationUuid9]: generateBlankStation({ uuid: stationUuid9 }),
        [stationUuid1]: generateBlankStation({
          uuid: stationUuid1,
          actionOrderUuids: [actionUuid1],
        }),
      },
      traverses: {
        [traverseUuid1]: generateBlankTraverse({ uuid: traverseUuid1 }),
      },
      evas: {
        [evaUuid1]: generateBlankEVA({
          uuid: evaUuid1,
          sequence: [
            { type: "station", uuid: stationUuid1 },
            { type: "traverse", uuid: traverseUuid1 },
          ],
        }),
      },
      actions: {
        [actionUuid1]: generateBlankAction({
          uuid: actionUuid1,
          stationUuid: stationUuid1,
        }),
      },
      rexes: {
        [rexUuid1]: generateBlankRex({ uuid: rexUuid1, evaUuid: evaUuid1 }),
      },
    } as unknown as Mission;
    const sendMdauDocHandle = { doc: vi.fn().mockReturnValue(sendMdauMission) };
    beforeEach(() => {
      globalValues.maestroV2.docHandles.set(MISSION_ID, sendMdauDocHandle as never);
    });

    it("does nothing when missionId is invalid", () => {
      mockSocket._handlers["sendMDAU"](null, { aegisStations: {} });
      expect(mockOpUpdateMdau).not.toHaveBeenCalled();
    });

    it("does nothing when missionId is NaN", () => {
      mockSocket._handlers["sendMDAU"](NaN, { aegisStations: {} });
      expect(mockOpUpdateMdau).not.toHaveBeenCalled();
    });

    it("does nothing when no doc handle is available for the mission", () => {
      globalValues.maestroV2.docHandles.delete(MISSION_ID);
      mockSocket._handlers["sendMDAU"](MISSION_ID, { aegisStations: {} });
      expect(mockOpUpdateMdau).not.toHaveBeenCalled();
    });

    it("calls opUpdateMdau with the resolved doc handle and the full mdau payload", () => {
      const mdau: MDAU.MaestroDataAegisUses = {
        aegisStations: {
          "station-uuid-9": {
            uuid: "station-uuid-9",
            name: "Vitest Station",
            duration: 30,
            actionOrderUuids: null,
            updatedAt: Date.now(),
          },
        },
      };
      mockSocket._handlers["sendMDAU"](MISSION_ID, mdau);
      expect(mockOpUpdateMdau).toHaveBeenCalledWith(sendMdauDocHandle, MISSION_ID, mdau);
    });

    it("rejects the payload when data validation fails, before any processing", () => {
      const errorSpy = vi.spyOn(serverLogger, "error").mockImplementation(() => {});
      const callback = vi.fn();
      const mdau: MDAU.MaestroDataAegisUses = {
        aegisAction: {
          "action-uuid-1": {
            uuid: "action-uuid-1",
            name: "Vitest Action",
            descriptionTask: null,
            duration: null,
            // noun-2 is not in the mission's noun catalog.
            actionDefinition: { verbUuid: "verb-1", nounUuid: "noun-2" },
            missionPriorityUuid: null,
            stmAction: false,
            actors: ["EV1"],
            enabled: true,
            updatedAt: Date.now(),
          },
        },
      };

      mockSocket._handlers["sendMDAU"](MISSION_ID, mdau, callback);

      expect(mockOpUpdateMdau).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "error",
          message: expect.stringContaining("Invalid MDAU payload"),
        })
      );

      errorSpy.mockRestore();
    });

    it("processes a fully-populated MDAU payload without logging any errors", async () => {
      // Build a full MDAU sample that exercises every top-level collection and
      // every field of every sub-type defined in MDAU.MaestroDataAegisUses.
      const now = Date.now();
      const stationUuid = "station-uuid-1";
      const traverseUuid = "traverse-uuid-1";
      const evaUuid = "eva-uuid-1";
      const actionUuid = "action-uuid-1";
      const rexUuid = "rex-uuid-1";

      const fullMdau: MDAU.MaestroDataAegisUses = {
        aegisStations: {
          [stationUuid]: {
            uuid: stationUuid,
            name: "Vitest Full Station",
            duration: 42,
            actionOrderUuids: [actionUuid],
            updatedAt: now,
          },
        },
        aegisTraverse: {
          [traverseUuid]: {
            uuid: traverseUuid,
            duration: 15,
            actionOrderUuids: null,
            updatedAt: now,
          },
        },
        aegisEva: {
          [evaUuid]: {
            uuid: evaUuid,
            name: "Vitest Full EVA",
            maestroEventId: "maestro-event-1",
            maestroEventUrl: "https://maestro.example/events/1",
            sequence: [
              { type: "station", uuid: stationUuid },
              { type: "traverse", uuid: traverseUuid },
            ],
            datetime: now,
            updatedAt: now,
          },
        },
        aegisAction: {
          [actionUuid]: {
            uuid: actionUuid,
            name: "Vitest Full Action",
            descriptionTask: "Collect the sample",
            duration: 12,
            actionDefinition: { verbUuid: "verb-1", nounUuid: "noun-1", adjectiveUuid: "adj-1" },
            missionPriorityUuid: "priority-1",
            stmAction: true,
            actors: ["EV1"],
            enabled: true,
            updatedAt: now,
          },
        },
        aegisRexes: {
          [rexUuid]: {
            uuid: rexUuid,
            petStartStopTimestamp: "2025-01-21T17:06:59.000Z",
            petValueAtStartStop: "+00:00:00",
            petRunning: true,
            isRunning: true,
            maestroControlled: true,
            executeEditMode: "unrestricted",
            updatedAt: now,
            maestroActivityProperties: {
              [stationUuid]: { color: "#ff0000", number: "1" },
              [traverseUuid]: { color: "#00ff00", number: "2" },
            },
            stationEntries: {
              [stationUuid]: {
                rexStatus: "in-progress",
                maestroPercentCompleteEv1: 50,
                maestroPercentCompleteEv2: 25,
              },
            },
            traverseEntries: {
              [traverseUuid]: {
                rexStatus: "pending",
                maestroPercentCompleteEv1: 0,
                maestroPercentCompleteEv2: 0,
              },
            },
            actionEntries: {
              [actionUuid]: {
                rexStatus: "complete",
                markerId: "M-001",
                containerId: "C-001",
                secondaryContainerId: "C-002",
              },
            },
          },
        },
      };

      const errorSpy = vi.spyOn(serverLogger, "error").mockImplementation(() => {});

      // Handler is synchronous and delegates the full payload to opUpdateMdau;
      // invoking it must not throw.
      expect(() => mockSocket._handlers["sendMDAU"](MISSION_ID, fullMdau)).not.toThrow();

      expect(mockOpUpdateMdau).toHaveBeenCalledTimes(1);
      expect(mockOpUpdateMdau).toHaveBeenCalledWith(sendMdauDocHandle, MISSION_ID, fullMdau);
      expect(errorSpy).not.toHaveBeenCalled();

      errorSpy.mockRestore();
    });
  });

  // ─── getExecuteUuids ───────────────────────────────────────────────────────

  describe("getExecuteUuids", () => {
    /**
     * Builds a mission doc containing an as-planned EVA scope and a REX scope
     * duplicated from it. Every duplicated entity keeps its `refUuid` and gets
     * a new `uuid`, which is exactly what getExecuteUuids has to pair up.
     */
    const buildRexMission = () => {
      // As-planned scope
      const plannedStation1 = generateBlankStation({ name: "Planned Station 1" });
      const plannedStation2 = generateBlankStation({ name: "Planned Station 2" });
      const plannedTraverse = generateBlankTraverse({ name: "Planned Traverse" });
      const plannedEva = generateBlankEVA({
        name: "Planned EVA",
        sequence: [
          { type: "station", uuid: plannedStation1.uuid },
          { type: "traverse", uuid: plannedTraverse.uuid },
          { type: "station", uuid: plannedStation2.uuid },
        ],
      });
      const plannedStationAction = generateBlankAction({
        name: "Planned Station Action",
        stationUuid: plannedStation1.uuid,
      });
      const plannedTraverseAction = generateBlankAction({
        name: "Planned Traverse Action",
        traverseUuid: plannedTraverse.uuid,
      });

      // REX scope — same refUuids, new uuids
      const rexStation1 = generateBlankStation({
        name: "Rex Station 1",
        refUuid: plannedStation1.refUuid,
      });
      const rexStation2 = generateBlankStation({
        name: "Rex Station 2",
        refUuid: plannedStation2.refUuid,
      });
      const rexTraverse = generateBlankTraverse({
        name: "Rex Traverse",
        refUuid: plannedTraverse.refUuid,
      });
      const rexEva = generateBlankEVA({
        name: "Rex EVA",
        refUuid: plannedEva.refUuid,
        sequence: [
          { type: "station", uuid: rexStation1.uuid },
          { type: "traverse", uuid: rexTraverse.uuid },
          { type: "station", uuid: rexStation2.uuid },
        ],
      });
      const rexStationAction = generateBlankAction({
        name: "Rex Station Action",
        refUuid: plannedStationAction.refUuid,
        stationUuid: rexStation1.uuid,
      });
      const rexTraverseAction = generateBlankAction({
        name: "Rex Traverse Action",
        refUuid: plannedTraverseAction.refUuid,
        traverseUuid: rexTraverse.uuid,
      });

      const rex = generateBlankRex({ name: "Vitest Rex", evaUuid: rexEva.uuid });

      // An unrelated EVA scope that must never appear in the resulting maps
      const otherStation = generateBlankStation({ name: "Other Station" });
      const otherEva = generateBlankEVA({
        name: "Other EVA",
        sequence: [{ type: "station", uuid: otherStation.uuid }],
      });
      const otherAction = generateBlankAction({
        name: "Other Action",
        stationUuid: otherStation.uuid,
      });

      const byUuid = <T extends { uuid: string }>(items: T[]): Record<string, T> =>
        Object.fromEntries(items.map((item) => [item.uuid, item]));

      const mission = {
        id: MISSION_ID,
        evas: byUuid([plannedEva, rexEva, otherEva]),
        stations: byUuid([
          plannedStation1,
          plannedStation2,
          rexStation1,
          rexStation2,
          otherStation,
        ]),
        traverses: byUuid([plannedTraverse, rexTraverse]),
        actions: byUuid([
          plannedStationAction,
          plannedTraverseAction,
          rexStationAction,
          rexTraverseAction,
          otherAction,
        ]),
        rexes: byUuid([rex]),
      } as unknown as Mission;

      return {
        mission,
        rex,
        plannedEva,
        rexEva,
        plannedStation1,
        plannedStation2,
        plannedTraverse,
        plannedStationAction,
        plannedTraverseAction,
        rexStation1,
        rexStation2,
        rexTraverse,
        rexStationAction,
        rexTraverseAction,
        otherEva,
        otherStation,
        otherAction,
      };
    };

    /** Registers a doc handle for MISSION_ID serving the given mission doc. */
    const setMissionDoc = (mission: Mission) => {
      globalValues.maestroV2.docHandles.set(MISSION_ID, {
        doc: vi.fn(() => mission),
      } as never);
    };

    it("maps every as-planned uuid to its REX copy", () => {
      const f = buildRexMission();
      setMissionDoc(f.mission);
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid, callback);

      expect(callback).toHaveBeenCalledWith({
        status: "success",
        executeUuidMap: {
          eva: { [f.plannedEva.uuid]: f.rexEva.uuid },
          station: {
            [f.plannedStation1.uuid]: f.rexStation1.uuid,
            [f.plannedStation2.uuid]: f.rexStation2.uuid,
          },
          traverse: { [f.plannedTraverse.uuid]: f.rexTraverse.uuid },
          action: {
            [f.plannedStationAction.uuid]: f.rexStationAction.uuid,
            [f.plannedTraverseAction.uuid]: f.rexTraverseAction.uuid,
          },
        },
      });
    });

    it("excludes entities belonging to other EVA scopes", () => {
      const f = buildRexMission();
      setMissionDoc(f.mission);
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid, callback);

      const { executeUuidMap } = callback.mock.calls[0][0];
      expect(executeUuidMap.eva).not.toHaveProperty(f.otherEva.uuid);
      expect(executeUuidMap.station).not.toHaveProperty(f.otherStation.uuid);
      expect(executeUuidMap.action).not.toHaveProperty(f.otherAction.uuid);
    });

    it("skips as-planned entities that have no REX counterpart", () => {
      const f = buildRexMission();
      // Simulate the second station being removed from the REX copy
      delete f.mission.stations[f.rexStation2.uuid];
      f.rexEva.sequence = f.rexEva.sequence.filter(
        (item) => item.uuid !== f.rexStation2.uuid
      ) as typeof f.rexEva.sequence;
      setMissionDoc(f.mission);
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid, callback);

      const { executeUuidMap } = callback.mock.calls[0][0];
      expect(executeUuidMap.station).toEqual({ [f.plannedStation1.uuid]: f.rexStation1.uuid });
      expect(executeUuidMap.station).not.toHaveProperty(f.plannedStation2.uuid);
    });

    it("ignores empty uuid placeholders in the EVA sequence", () => {
      const f = buildRexMission();
      f.plannedEva.sequence = [
        ...f.plannedEva.sequence,
        { type: "traverse", uuid: "" },
        { type: "station", uuid: "" },
      ] as typeof f.plannedEva.sequence;
      setMissionDoc(f.mission);
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid, callback);

      const { executeUuidMap } = callback.mock.calls[0][0];
      expect(Object.keys(executeUuidMap.station)).not.toContain("");
      expect(Object.keys(executeUuidMap.traverse)).not.toContain("");
      expect(Object.keys(executeUuidMap.station)).toHaveLength(2);
    });

    it("does not call the callback when missionId is invalid", () => {
      const f = buildRexMission();
      setMissionDoc(f.mission);
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](null, f.rex.uuid, callback);
      mockSocket._handlers["getExecuteUuids"](NaN, f.rex.uuid, callback);

      expect(callback).not.toHaveBeenCalled();
    });

    it("returns an error when no doc handle exists for the mission", () => {
      globalValues.maestroV2.docHandles.delete(MISSION_ID);
      const errorSpy = vi.spyOn(serverLogger, "error").mockImplementation(() => {});
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, "any-rex-uuid", callback);

      expect(callback).toHaveBeenCalledWith({
        status: "error",
        message: expect.stringContaining("No doc handle available"),
      });
      errorSpy.mockRestore();
    });

    it("returns an error when the rex does not exist", () => {
      const f = buildRexMission();
      setMissionDoc(f.mission);
      const errorSpy = vi.spyOn(serverLogger, "error").mockImplementation(() => {});
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, "missing-rex-uuid", callback);

      expect(callback).toHaveBeenCalledWith({
        status: "error",
        message: expect.stringContaining("missing-rex-uuid"),
      });
      errorSpy.mockRestore();
    });

    it("returns an error when the rex references a missing EVA", () => {
      const f = buildRexMission();
      delete f.mission.evas[f.rexEva.uuid];
      setMissionDoc(f.mission);
      const errorSpy = vi.spyOn(serverLogger, "error").mockImplementation(() => {});
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid, callback);

      expect(callback).toHaveBeenCalledWith({
        status: "error",
        message: expect.stringContaining("missing EVA"),
      });
      errorSpy.mockRestore();
    });

    it("returns an error when no as-planned EVA matches the rex EVA refUuid", () => {
      const f = buildRexMission();
      // Removing the as-planned EVA leaves only the REX EVA carrying that refUuid
      delete f.mission.evas[f.plannedEva.uuid];
      setMissionDoc(f.mission);
      const errorSpy = vi.spyOn(serverLogger, "error").mockImplementation(() => {});
      const callback = vi.fn();

      mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid, callback);

      expect(callback).toHaveBeenCalledWith({
        status: "error",
        message: expect.stringContaining("No as-planned EVA found"),
      });
      errorSpy.mockRestore();
    });

    it("does not throw when no callback is provided", () => {
      const f = buildRexMission();
      setMissionDoc(f.mission);

      expect(() => mockSocket._handlers["getExecuteUuids"](MISSION_ID, f.rex.uuid)).not.toThrow();
    });
  });

  // ─── getDebugInfo ──────────────────────────────────────────────────────────

  describe("getDebugInfo", () => {
    it("calls callback with debug info", () => {
      const callback = vi.fn();
      mockSocket._handlers["getDebugInfo"](callback);
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          docListenerMissionIds: expect.any(Array),
          evaSubscriptions: expect.any(Object),
          visitors: expect.any(Object),
        })
      );
    });
  });
});
