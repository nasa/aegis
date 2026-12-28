import { EventEmitter } from "eventemitter3";
import type { PeerId } from "@automerge/automerge-repo";

/**
 * Stand-in for the vendor WebSocket adapter. Records the url it was constructed
 * with and whether connect/disconnect/send were delegated, and lets tests drive
 * the peer lifecycle events.
 */
class FakeInnerAdapter extends EventEmitter {
  static instances: FakeInnerAdapter[] = [];

  connectCalls = 0;
  disconnectCalls = 0;
  sent: unknown[] = [];
  peerId?: PeerId;
  connectedPeerIds: PeerId[] = [];
  socket?: { readyState?: number };
  onClose = (_event?: { code?: number; reason?: string }): void => {
    this.emit("peer-disconnected", { peerId: "server" as PeerId });
  };

  constructor(
    public url: string,
    public retryInterval?: number
  ) {
    super();
    FakeInnerAdapter.instances.push(this);
  }

  connect(peerId: PeerId): void {
    this.connectCalls += 1;
    this.connectedPeerIds.push(peerId);
    this.socket = { readyState: 1 };
  }
  disconnect(): void {
    this.disconnectCalls += 1;
    this.socket = undefined;
  }
  send(message: unknown): void {
    this.sent.push(message);
  }
}

vi.mock("@automerge/automerge-repo-network-websocket", () => ({
  BrowserWebSocketClientAdapter: FakeInnerAdapter,
}));

const { VersionGatedNetworkAdapter } = await import("../../../client/automerge-network-adapter");

/** The epoch is a uuid generated when the API process boots. */
const PAGE_EPOCH = "8f14e45f-ceea-467a-9c3e-1b2c3d4e5f60";
/** A restarted API — the case a bare `compose up -d` deploy produces. */
const OTHER_EPOCH = "1c8a9b2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d";
const PEER_ID = "test-peer" as PeerId;

const versionResponse = (epoch: string) => ({
  ok: true,
  json: async () => ({ version: "1.2.1", gitCommit: "abc", serverEpochUuid: epoch }),
});

const makeAdapter = (
  overrides: Partial<{
    initiallyAuthenticated: boolean;
    onConnectionStatusChange: (status: ConnectionStatus) => void;
  }> = {}
) =>
  new VersionGatedNetworkAdapter({
    url: "https://example.test/api/automergeSocket/",
    serverEpochUuid: PAGE_EPOCH,
    ...overrides,
  });

const lastInner = () => FakeInnerAdapter.instances[FakeInnerAdapter.instances.length - 1];

describe("VersionGatedNetworkAdapter", () => {
  beforeEach(() => {
    FakeInnerAdapter.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn());
    // jsdom disallows assigning to window.location.href by default
    vi.stubGlobal("location", { pathname: "/mission/34", search: "", href: "" });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("puts the page epoch in the socket url", () => {
    makeAdapter();
    expect(lastInner().url).toBe(
      `https://example.test/api/automergeSocket/?serverEpochUuid=${encodeURIComponent(PAGE_EPOCH)}`
    );
  });

  test("disables the inner adapter's own retry timer", () => {
    makeAdapter();
    // 0 would busy-loop rather than disable, so a very large interval is used.
    expect(lastInner().retryInterval).toBeGreaterThan(60_000);
  });

  test("becomes ready within one second even when the server is unreachable", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);

    expect(adapter.isReady()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(adapter.isReady()).toBe(true);
    await expect(adapter.whenReady()).resolves.toBeUndefined();
  });

  test("never emits close, which would remove it from the network subsystem", () => {
    const adapter = makeAdapter();
    const onClose = vi.fn();
    adapter.on("close", onClose);
    adapter.connect(PEER_ID);

    lastInner().emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });
    lastInner().emit("peer-disconnected", { peerId: "server" as PeerId });
    adapter.disconnect();

    expect(onClose).not.toHaveBeenCalled();
  });

  test("keeps polling without redirecting while the server is unreachable", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);

    await vi.advanceTimersByTimeAsync(15_000);

    expect(fetch).toHaveBeenCalled();
    expect(window.location.href).toBe("");
  });

  test("reconnects through the inner adapter once the epoch still matches", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(PAGE_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    expect(inner.connectCalls).toBe(1);

    // A dropped connection resumes polling, and a matching epoch retries.
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });
    inner.emit("peer-disconnected", { peerId: "server" as PeerId });
    await vi.advanceTimersByTimeAsync(5000);

    expect(inner.connectCalls).toBe(2);
    expect(window.location.href).toBe("");
  });

  test("blocks and redirects when the server reports a different epoch", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(OTHER_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-disconnected", { peerId: "server" as PeerId });

    await vi.advanceTimersByTimeAsync(5000);

    expect(window.location.href).toBe("/versionCheck?returnUrl=%2Fmission%2F34");

    // Blocked permanently: no further polling and no further connect attempts.
    const connectCallsWhenBlocked = inner.connectCalls;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(inner.connectCalls).toBe(connectCallsWhenBlocked);
  });

  test("blocks immediately when the page itself has no epoch", () => {
    const adapter = new VersionGatedNetworkAdapter({
      url: "https://example.test/api/automergeSocket/",
      serverEpochUuid: "",
    });
    adapter.connect(PEER_ID);

    // The socket is never opened, so no stale change can reach the server.
    expect(lastInner().connectCalls).toBe(0);
    expect(window.location.href).toBe("/versionCheck?returnUrl=%2Fmission%2F34");

    // Still satisfies whenReady() so a blocked gate cannot hang the app.
    vi.advanceTimersByTime(1000);
    expect(adapter.isReady()).toBe(true);
  });

  test("blocks when the server reports no epoch at all", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ version: "1.2.1", gitCommit: "abc" }),
    });
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-disconnected", { peerId: "server" as PeerId });

    await vi.advanceTimersByTimeAsync(5000);

    expect(window.location.href).toBe("/versionCheck?returnUrl=%2Fmission%2F34");

    const connectCallsWhenBlocked = inner.connectCalls;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(inner.connectCalls).toBe(connectCallsWhenBlocked);
  });

  test("does not forward messages to a disconnected inner adapter", () => {
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();

    adapter.send({ type: "sync" } as never);
    expect(inner.sent).toHaveLength(0);

    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });
    adapter.send({ type: "sync" } as never);
    expect(inner.sent).toHaveLength(1);
  });

  test("disconnecting while connected is terminal", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(PAGE_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    const onPeerDisconnected = vi.fn();
    adapter.on("peer-disconnected", onPeerDisconnected);

    // The real vendor adapter emits peer-disconnected synchronously from here.
    adapter.disconnect();
    inner.emit("peer-disconnected", { peerId: "server" as PeerId });

    const connectCallsAtDisconnect = inner.connectCalls;
    await vi.advanceTimersByTimeAsync(30_000);

    expect(onPeerDisconnected).not.toHaveBeenCalled();
    expect(inner.connectCalls).toBe(connectCallsAtDisconnect);
    expect(window.location.href).toBe("");
  });

  test("ignores an epoch check that resolves after disconnect", async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    const connectCallsAtStart = inner.connectCalls;

    // Kick off a poll, then shut down while its response is still pending.
    await vi.advanceTimersByTimeAsync(5000);
    adapter.disconnect();

    resolveFetch(versionResponse(OTHER_EPOCH));
    await vi.advanceTimersByTimeAsync(30_000);

    expect(inner.connectCalls).toBe(connectCallsAtStart);
    expect(window.location.href).toBe("");
  });

  test("aborts the in-flight epoch fetch on disconnect", async () => {
    let capturedSignal: AbortSignal | undefined;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (_url: string, init: RequestInit) => {
        capturedSignal = init.signal ?? undefined;
        return new Promise(() => {});
      }
    );
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);

    await vi.advanceTimersByTimeAsync(5000);
    expect(capturedSignal?.aborted).toBe(false);

    adapter.disconnect();
    expect(capturedSignal?.aborted).toBe(true);
  });

  test("reports connection status transitions", () => {
    const onConnectionStatusChange = vi.fn();
    const adapter = makeAdapter({ onConnectionStatusChange });
    adapter.connect(PEER_ID);
    const inner = lastInner();

    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });
    inner.emit("peer-disconnected", { peerId: "server" as PeerId });

    expect(onConnectionStatusChange.mock.calls.map((call) => call[0])).toEqual([
      "connecting",
      "connected",
      "disconnected",
    ]);
  });

  test("connects with the repo peer id plus a new random suffix on every connection", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(PAGE_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });
    inner.emit("peer-disconnected", { peerId: "server" as PeerId });
    await vi.advanceTimersByTimeAsync(5000);

    const [firstConnectionPeerId, secondConnectionPeerId] = inner.connectedPeerIds;
    expect(firstConnectionPeerId).toMatch(/^test-peer-[a-z0-9]{1,3}$/);
    expect(secondConnectionPeerId).toMatch(/^test-peer-[a-z0-9]{1,3}$/);
    expect(secondConnectionPeerId).not.toBe(firstConnectionPeerId);
    // The vendor adapter asserts that a reconnect uses the peer id it already holds.
    expect(inner.peerId).toBe(secondConnectionPeerId);
    // The repo itself keeps its own peer id.
    expect(adapter.peerId).toBe(PEER_ID);
  });

  test("translates between the repo peer id and the connection peer id on messages", () => {
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    const [connectionPeerId] = inner.connectedPeerIds;
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    adapter.send({ type: "sync", senderId: PEER_ID, targetId: "server" } as never);
    expect(inner.sent).toEqual([{ type: "sync", senderId: connectionPeerId, targetId: "server" }]);

    const onMessage = vi.fn();
    adapter.on("message", onMessage);
    inner.emit("message", { type: "sync", senderId: "server", targetId: connectionPeerId });
    expect(onMessage).toHaveBeenCalledWith({ type: "sync", senderId: "server", targetId: PEER_ID });
  });

  test("reconnect closes the active socket and opens a new connection with a fresh peer id", () => {
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    const [firstPeerId] = inner.connectedPeerIds;
    adapter.reconnect();

    expect(inner.disconnectCalls).toBe(1);
    expect(inner.connectCalls).toBe(2);
    expect(inner.connectedPeerIds[1]).not.toBe(firstPeerId);
  });

  test("reconnect is a no-op after disconnect", () => {
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    adapter.disconnect();

    adapter.reconnect();

    expect(inner.connectCalls).toBe(1);
  });

  test("stays dormant when started unauthenticated and connects once reconnect is called", async () => {
    const onConnectionStatusChange = vi.fn();
    const adapter = makeAdapter({
      initiallyAuthenticated: false,
      onConnectionStatusChange,
    });
    adapter.connect(PEER_ID);
    const inner = lastInner();

    expect(adapter.isReady()).toBe(true);
    expect(inner.connectCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetch).not.toHaveBeenCalled();
    expect(inner.connectCalls).toBe(0);

    adapter.reconnect();
    expect(inner.connectCalls).toBe(1);
    expect(onConnectionStatusChange.mock.calls.map((c) => c[0])).toEqual([
      "disconnected",
      "connecting",
    ]);
  });

  test("pause closes the socket and stops polling until a later reconnect", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(PAGE_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    adapter.pause();
    expect(inner.disconnectCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetch).not.toHaveBeenCalled();
    expect(inner.connectCalls).toBe(1);

    adapter.reconnect();
    expect(inner.connectCalls).toBe(2);
  });

  test("blocks reconnects and redirects to /versionCheck on close code 1008", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(PAGE_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    inner.onClose({ code: 1008 });

    expect(window.location.href).toBe("/versionCheck?reason=permissions&returnUrl=%2Fmission%2F34");
    const callsWhenBlocked = inner.connectCalls;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(inner.connectCalls).toBe(callsWhenBlocked);
    // The policy-violation warning may be sent to the remote log endpoint; only the epoch poll must stop.
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/version"),
      expect.anything()
    );
  });

  test("blocks reconnects and reloads the current URL on close code 1008 for an archived mission", async () => {
    vi.stubGlobal("location", { pathname: "/mission/34", search: "?eva=abc", href: "" });
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(versionResponse(PAGE_EPOCH));
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    inner.onClose({ code: 1008, reason: "Mission archived" });

    expect(window.location.href).toBe("/mission/34?eva=abc");
    const callsWhenBlocked = inner.connectCalls;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(inner.connectCalls).toBe(callsWhenBlocked);
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/version"),
      expect.anything()
    );
  });

  test("drops send when the underlying socket is already closing", () => {
    const adapter = makeAdapter();
    adapter.connect(PEER_ID);
    const inner = lastInner();
    inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });

    inner.socket = { readyState: 2 };
    adapter.send({ type: "sync" } as never);
    expect(inner.sent).toHaveLength(0);
  });

  test.each([
    ["401 status", { ok: false, status: 401, type: "basic" }],
    ["opaque redirect", { ok: false, status: 0, type: "opaqueredirect" }],
  ])(
    "redirects to the current URL when /oauth2/auth reports an expired Launchpad session (%s)",
    async (_label, authResponse) => {
      vi.stubGlobal("location", { pathname: "/mission/34", search: "?tab=eva", href: "" });
      (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (url.startsWith("/api/v1/version")) return Promise.resolve(versionResponse(PAGE_EPOCH));
        if (url === "/oauth2/auth") return Promise.resolve(authResponse);
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const adapter = makeAdapter();
      adapter.connect(PEER_ID);
      const inner = lastInner();
      inner.emit("peer-candidate", { peerId: "server" as PeerId, peerMetadata: {} });
      inner.emit("peer-disconnected", { peerId: "server" as PeerId });

      await vi.advanceTimersByTimeAsync(5000);

      expect(window.location.href).toBe("/mission/34?tab=eva");
      // Blocked after redirect: no further reconnect attempts.
      expect(inner.connectCalls).toBe(1);
    }
  );
});
