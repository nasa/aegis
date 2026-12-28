import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { globalValues } from "server/express/global";
import {
  notifyMissionArchiveChange,
  removeRevokedUsersFromInspectorRoom,
  setupSocketIO,
} from "server/express/sockets";
import { serverLogger } from "utils/logging/serverLogger";

vi.mock("utils/logging/serverLogger", () => ({
  serverLogger: { warning: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

type Handler = (...args: unknown[]) => unknown;

/** Every emit sent through io.to(room) or socket.to(room), in order */
let roomEmits: { room: string | string[]; event: string; payload: unknown }[];
let connectionHandler: Handler;

const fakeIo = {
  on: (event: string, handler: Handler) => {
    if (event === "connection") connectionHandler = handler;
  },
  to: (room: string | string[]) => ({
    emit: (event: string, payload: unknown) => roomEmits.push({ room, event, payload }),
  }),
};

/** `session` is the app session read from the handshake cookie; undefined when none was attached. */
const connectFakeSocket = (
  socketId: string,
  session: { appUser?: Partial<AppUser> } | undefined = {}
) => {
  const handlers = new Map<string, Handler>();
  const socket = {
    id: socketId,
    connected: true,
    request: { session },
    rooms: new Set<string>(),
    emit: vi.fn(),
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    join: (room: string) => socket.rooms.add(room),
    leave: (room: string) => socket.rooms.delete(room),
    to: fakeIo.to,
    fire: (event: string, ...args: unknown[]) => handlers.get(event)(...args),
  };
  connectionHandler(socket);
  return socket;
};

let persistedUsers: Record<number, { id: number; username: string; isSuperAdmin: boolean }>;

const appVersion: AppVersion = { version: "1", gitCommit: "abc", serverEpochUuid: "epoch" };
const joinData = (username: string, connectedAt = 1000): VisitorJoinData => ({
  clientAppVersion: appVersion,
  appUser: { username } as AppUser,
  launchpadUser: { auid: `${username}-auid` } as LaunchpadUser,
  connectedAt,
});
const missionPage = (
  missionId: number,
  permission: "editor" | "viewer" = "editor"
): VisitorPageData => ({
  page: "mission",
  missionId,
  permission,
});
const homePage: VisitorPageData = {
  page: "home",
  missionId: null,
  permission: null,
};

const statusEmitsTo = (missionId: number) =>
  roomEmits
    .filter((emit) => emit.room === `mission:${missionId}` && emit.event === "statusFromServer")
    .map((emit) => (emit.payload as StatusFromServer).visitorCounts);

beforeEach(() => {
  vi.clearAllMocks();
  roomEmits = [];
  persistedUsers = {
    1: { id: 1, username: "root", isSuperAdmin: true },
    2: { id: 2, username: "alice", isSuperAdmin: false },
    3: { id: 3, username: "bob", isSuperAdmin: false },
  };
  globalValues.orm = {
    em: {
      fork: () => ({
        findOne: vi.fn(async (_model: unknown, where: { id?: number }) => {
          const row = where.id !== undefined ? persistedUsers[where.id] : undefined;
          return row ? { ...row } : null;
        }),
      }),
    },
  } as unknown as GlobalValues["orm"];
  globalValues.serverSocketStatus.visitorsData.length = 0;
  globalValues.appVersion = appVersion;
  globalValues.socketio = fakeIo as unknown as GlobalValues["socketio"];
  setupSocketIO();
});

afterEach(() => {
  clearInterval(globalValues.socketInterval);
  globalValues.socketInterval = null;
  globalValues.socketio = null;
  globalValues.serverSocketStatus.visitorsData.length = 0;
});

describe("notifyMissionArchiveChange", () => {
  test.each([
    [true, "missionArchived"],
    [false, "missionUnarchived"],
  ])(
    "archived=%s sends %s to the mission room and the inspector room in one emit",
    (archived, event) => {
      notifyMissionArchiveChange(4, archived);

      expect(roomEmits).toEqual([{ room: ["mission:4", "inspector"], event, payload: 4 }]);
    }
  );
});

describe("default namespace visitors", () => {
  test("visitorJoin records the visitor without joining a mission room", () => {
    const socket = connectFakeSocket("socket-a");
    socket.fire("visitorJoin", joinData("alice"));

    expect(globalValues.serverSocketStatus.visitorsData).toEqual([
      {
        socketId: "socket-a",
        ...joinData("alice"),
        page: null,
        missionId: null,
        permission: null,
      },
    ]);
    expect(socket.rooms.size).toBe(0);
    expect(roomEmits.some((emit) => emit.event === "statusFromServer")).toBe(false);
  });

  test("a non-mission page is recorded without joining a room", () => {
    const socket = connectFakeSocket("socket-a");
    socket.fire("visitorJoin", joinData("alice"));
    socket.fire("visitorPageChange", { ...homePage, page: "admin" });

    expect(globalValues.serverSocketStatus.visitorsData[0]).toMatchObject({
      page: "admin",
      missionId: null,
    });
    expect(socket.rooms.size).toBe(0);
  });

  test("a mission page joins the mission room and sends its counts", () => {
    const editor = connectFakeSocket("socket-a");
    editor.fire("visitorJoin", joinData("alice"));
    editor.fire("visitorPageChange", missionPage(4));
    const viewer = connectFakeSocket("socket-b");
    viewer.fire("visitorJoin", joinData("bob"));
    viewer.fire("visitorPageChange", { ...missionPage(4, "viewer"), page: "dashboard" });

    expect([...editor.rooms]).toEqual(["mission:4"]);
    expect([...viewer.rooms]).toEqual(["mission:4"]);
    expect(statusEmitsTo(4)).toEqual([
      { editors: 1, viewers: 0 },
      { editors: 1, viewers: 1 },
    ]);
  });

  test("switching missions leaves the previous mission room", () => {
    const socket = connectFakeSocket("socket-a");
    socket.fire("visitorJoin", joinData("alice"));
    socket.fire("visitorPageChange", missionPage(4));
    socket.fire("visitorPageChange", missionPage(5));

    expect([...socket.rooms]).toEqual(["mission:5"]);
    expect(statusEmitsTo(4)).toEqual([
      { editors: 1, viewers: 0 },
      { editors: 0, viewers: 0 },
    ]);
    expect(statusEmitsTo(5)).toEqual([{ editors: 1, viewers: 0 }]);
  });

  test("leaving a mission for the home page leaves the room and stops counting the visitor", () => {
    const socket = connectFakeSocket("socket-a");
    socket.fire("visitorJoin", joinData("alice"));
    socket.fire("visitorPageChange", missionPage(4));
    socket.fire("visitorPageChange", homePage);

    expect(socket.rooms.size).toBe(0);
    expect(globalValues.serverSocketStatus.visitorsData[0]).toMatchObject({
      page: "home",
      missionId: null,
      permission: null,
    });
    expect(statusEmitsTo(4).at(-1)).toEqual({ editors: 0, viewers: 0 });
  });

  test("visitorJoin sent again keeps the reported page, mission and connect time", () => {
    const socket = connectFakeSocket("socket-a");
    socket.fire("visitorJoin", { ...joinData("alice"), appUser: null });
    socket.fire("visitorPageChange", missionPage(4));
    socket.fire("visitorJoin", joinData("alice", 5000));

    expect(globalValues.serverSocketStatus.visitorsData).toHaveLength(1);
    expect(globalValues.serverSocketStatus.visitorsData[0]).toMatchObject({
      appUser: { username: "alice" },
      connectedAt: 1000,
      page: "mission",
      missionId: 4,
      permission: "editor",
    });
    expect([...socket.rooms]).toEqual(["mission:4"]);
  });

  test("a page change before visitorJoin is ignored", () => {
    const socket = connectFakeSocket("socket-a");
    socket.fire("visitorPageChange", missionPage(4));
    expect(globalValues.serverSocketStatus.visitorsData).toHaveLength(0);
    expect(socket.rooms.size).toBe(0);
  });

  test("malformed payloads are logged as errors without throwing", () => {
    const socket = connectFakeSocket("socket-a");
    expect(() => socket.fire("visitorJoin", null)).not.toThrow();
    expect(() => socket.fire("visitorJoin", undefined)).not.toThrow();
    expect(serverLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        logId: "socket:visitorJoin:unhandledErrorWhileProcessingVisitorJoin",
      }),
      expect.any(Error)
    );

    socket.fire("visitorJoin", joinData("alice"));
    expect(() => socket.fire("visitorPageChange", null)).not.toThrow();
    expect(serverLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        logId: "socket:visitorPageChange:unhandledErrorWhileProcessingPageChange",
      }),
      expect.any(Error)
    );
  });

  test("a page change without a missionId counts as no mission and does not break the heartbeat or disconnect", () => {
    vi.useFakeTimers();
    try {
      // The heartbeat interval is created on the first connection, so connect under fake timers
      const socket = connectFakeSocket("socket-a");
      socket.fire("visitorJoin", joinData("alice"));
      socket.fire("visitorPageChange", missionPage(4));
      expect(() => socket.fire("visitorPageChange", { page: "mission" })).not.toThrow();

      expect(socket.rooms.size).toBe(0);
      expect(statusEmitsTo(4).at(-1)).toEqual({ editors: 0, viewers: 0 });
      expect(() => vi.advanceTimersByTime(10000)).not.toThrow();
      expect(() => socket.fire("disconnect")).not.toThrow();
      expect(serverLogger.error).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test("disconnect removes the visitor and updates its mission room", () => {
    const leaving = connectFakeSocket("socket-a");
    leaving.fire("visitorJoin", joinData("alice"));
    leaving.fire("visitorPageChange", missionPage(4));
    const staying = connectFakeSocket("socket-b");
    staying.fire("visitorJoin", joinData("bob"));
    staying.fire("visitorPageChange", missionPage(4, "viewer"));

    leaving.fire("disconnect");

    expect(globalValues.serverSocketStatus.visitorsData.map((v) => v.socketId)).toEqual([
      "socket-b",
    ]);
    expect(statusEmitsTo(4).at(-1)).toEqual({ editors: 0, viewers: 1 });
  });

  // A missionId is used as a room name, so "inspector" would have joined the inspector room
  test.each([
    ["the inspector room name", "inspector"],
    ["an array", ["inspector"]],
    ["an object with a toString key", { toString: 123 }],
    ["a non-integer number", 1.5],
    ["zero", 0],
  ])("a page change with a missionId of %s is rejected and changes nothing", (_, missionId) => {
    vi.useFakeTimers();
    try {
      // The heartbeat interval is created on the first connection, so connect under fake timers
      const socket = connectFakeSocket("socket-a");
      socket.fire("visitorJoin", joinData("alice"));
      socket.fire("visitorPageChange", missionPage(4));
      roomEmits = [];
      socket.fire("visitorPageChange", { page: "mission", missionId, permission: "editor" });

      expect([...socket.rooms]).toEqual(["mission:4"]);
      expect(globalValues.serverSocketStatus.visitorsData[0]).toMatchObject({
        page: "mission",
        missionId: 4,
      });
      expect(roomEmits).toEqual([]);
      expect(serverLogger.warning).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "socket:visitorPageChange:rejectedPageChangeWithInvalidMissionId",
        })
      );
      expect(() => vi.advanceTimersByTime(10000)).not.toThrow();
      expect(serverLogger.error).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ["no session attached", undefined],
    ["an empty session", {}],
    ["a non-super-admin session", { appUser: { id: 2, username: "alice", isSuperAdmin: false } }],
    [
      "an admin session that is not a super admin",
      { appUser: { id: 3, username: "bob", isAdmin: true } },
    ],
    [
      "a deleted super-admin user",
      { appUser: { id: 999, username: "deleted-root", isSuperAdmin: true } },
    ],
    ["a demoted super-admin user", { appUser: { id: 2, username: "alice", isSuperAdmin: true } }],
  ])(
    "inspectorJoin from a socket with %s does not join or receive visitors",
    async (_, session) => {
      const socket = connectFakeSocket("socket-a", session);
      const acknowledge = vi.fn();
      await socket.fire("inspectorJoin", acknowledge);

      expect(acknowledge).toHaveBeenCalledWith(false);
      expect(socket.rooms.has("inspector")).toBe(false);
      expect(roomEmits.filter((e) => e.room === "inspector")).toEqual([]);
      expect(serverLogger.warning).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "socket:inspectorJoin:rejectedSocketWithoutSuperAdminSession",
        })
      );
    }
  );

  test("inspectorJoin from a super-admin session joins and receives visitors", async () => {
    const socket = connectFakeSocket("socket-a", {
      appUser: { id: 1, username: "root", isSuperAdmin: true },
    });
    const acknowledge = vi.fn();
    await socket.fire("inspectorJoin", acknowledge);

    expect(acknowledge).toHaveBeenCalledWith(true);
    expect(socket.rooms.has("inspector")).toBe(true);
    expect(roomEmits).toContainEqual({
      room: "inspector",
      event: "inspectorUpdate",
      payload: globalValues.serverSocketStatus,
    });
  });

  test("inspectorJoin without an acknowledgement function still joins", async () => {
    const socket = connectFakeSocket("socket-a", {
      appUser: { id: 1, username: "root", isSuperAdmin: true },
    });
    await expect(
      Promise.resolve(socket.fire("inspectorJoin", "not a function"))
    ).resolves.toBeUndefined();
    expect(socket.rooms.has("inspector")).toBe(true);
  });

  test("inspectorJoin logs an error and rejects when reading the session throws", async () => {
    const socket = connectFakeSocket("socket-a");
    Object.defineProperty(socket.request, "session", {
      get: () => {
        throw new TypeError("cookie read failed");
      },
    });
    const acknowledge = vi.fn();
    await expect(
      Promise.resolve(socket.fire("inspectorJoin", acknowledge))
    ).resolves.toBeUndefined();

    expect(acknowledge).toHaveBeenCalledWith(false);
    expect(socket.rooms.has("inspector")).toBe(false);
    expect(serverLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        logId: "socket:inspectorJoin:unhandledErrorWhileCheckingInspectorSession",
      }),
      expect.any(TypeError)
    );
  });

  test("removing revoked users evicts deleted and demoted super admins from the inspector room", async () => {
    persistedUsers[4] = { id: 4, username: "carol", isSuperAdmin: true };
    persistedUsers[5] = { id: 5, username: "dave", isSuperAdmin: true };
    const sessionFor = (id: number) => ({
      appUser: { id, username: persistedUsers[id].username, isSuperAdmin: true },
    });
    const stillSuperAdmin = connectFakeSocket("socket-root", sessionFor(1));
    const demoted = connectFakeSocket("socket-carol", sessionFor(4));
    const deleted = connectFakeSocket("socket-dave", sessionFor(5));
    const unaffected = connectFakeSocket("socket-carol-unaffected", sessionFor(4));
    for (const socket of [stillSuperAdmin, demoted, deleted, unaffected]) {
      await socket.fire("inspectorJoin");
      expect(socket.rooms.has("inspector")).toBe(true);
    }
    // carol's second socket leaves on its own, so it is no longer tracked.
    unaffected.fire("inspectorLeave");
    unaffected.join("inspector");

    persistedUsers[4].isSuperAdmin = false;
    delete persistedUsers[5];
    expect(await removeRevokedUsersFromInspectorRoom([1, 4, 5])).toBe(2);

    expect(stillSuperAdmin.rooms.has("inspector")).toBe(true);
    expect(demoted.rooms.has("inspector")).toBe(false);
    expect(deleted.rooms.has("inspector")).toBe(false);
    expect(unaffected.rooms.has("inspector")).toBe(true);
    // A second call finds nothing left to remove.
    expect(await removeRevokedUsersFromInspectorRoom([4, 5])).toBe(0);
  });

  test("removing revoked users ignores inspector sockets that disconnected", async () => {
    persistedUsers[6] = { id: 6, username: "erin", isSuperAdmin: true };
    const socket = connectFakeSocket("socket-erin", {
      appUser: { id: 6, username: "erin", isSuperAdmin: true },
    });
    await socket.fire("inspectorJoin");
    socket.fire("disconnect");
    delete persistedUsers[6];
    expect(await removeRevokedUsersFromInspectorRoom([6])).toBe(0);
  });

  test("inspectorLeave during inspectorJoin lookup prevents the socket from joining", async () => {
    let releaseLookup: () => void = () => {};
    const originalFindOne = globalValues.orm.em.fork().findOne;
    globalValues.orm = {
      em: {
        fork: () => ({
          findOne: () =>
            new Promise((resolve) => {
              releaseLookup = () => resolve({ ...persistedUsers[1] });
            }),
        }),
      },
    } as unknown as GlobalValues["orm"];

    const socket = connectFakeSocket("socket-race-leave", {
      appUser: { id: 1, username: "root", isSuperAdmin: true },
    });
    const acknowledge = vi.fn();
    const joinPromise = socket.fire("inspectorJoin", acknowledge);
    socket.fire("inspectorLeave");
    releaseLookup();
    await joinPromise;

    expect(acknowledge).toHaveBeenCalledWith(false);
    expect(socket.rooms.has("inspector")).toBe(false);
    expect(originalFindOne).toBeDefined();
  });

  test("revoking a super admin during inspectorJoin lookup prevents the socket from joining", async () => {
    persistedUsers[7] = { id: 7, username: "frank", isSuperAdmin: true };
    let releaseLookup: () => void = () => {};
    let lookupStartedResolve: () => void = () => {};
    const lookupStarted = new Promise<void>((resolve) => {
      lookupStartedResolve = resolve;
    });
    globalValues.orm = {
      em: {
        fork: () => ({
          findOne: (_model: unknown, where: { id?: number }) => {
            if (where.id === 7) {
              lookupStartedResolve();
              return new Promise((resolve) => {
                releaseLookup = () => resolve({ id: 7, username: "frank", isSuperAdmin: true });
              });
            }
            return Promise.resolve(null);
          },
        }),
      },
    } as unknown as GlobalValues["orm"];

    const socket = connectFakeSocket("socket-race-revoke", {
      appUser: { id: 7, username: "frank", isSuperAdmin: true },
    });
    const acknowledge = vi.fn();
    const joinPromise = socket.fire("inspectorJoin", acknowledge);
    await lookupStarted;
    await removeRevokedUsersFromInspectorRoom([7]);
    releaseLookup();
    await joinPromise;

    expect(acknowledge).toHaveBeenCalledWith(false);
    expect(socket.rooms.has("inspector")).toBe(false);
  });

  test("inspectorLeave leaves the inspector room", async () => {
    const socket = connectFakeSocket("socket-a", {
      appUser: { id: 1, username: "root", isSuperAdmin: true },
    });
    await socket.fire("inspectorJoin");
    expect(socket.rooms.has("inspector")).toBe(true);

    socket.fire("inspectorLeave");
    expect(socket.rooms.has("inspector")).toBe(false);
  });
});
