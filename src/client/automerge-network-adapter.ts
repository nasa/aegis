import { EventEmitter } from "eventemitter3";
import type {
  NetworkAdapterEvents,
  NetworkAdapterInterface,
  PeerId,
  PeerMetadata,
} from "@automerge/automerge-repo";
import type { Message } from "@automerge/automerge-repo";
import { BrowserWebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket";
import { clientLogger } from "utils/logging/clientLogger";

/** How often to re-check the server epoch while disconnected. */
const POLL_INTERVAL_MS = 5000;

/**
 * The inner adapter installs its own unconditional retry timer at construction
 * time and there is no way to disable it — passing 0 produces a busy loop rather
 * than "off". A very large interval keeps it dormant so this wrapper owns retry
 * timing exclusively.
 */
const INNER_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * The inner adapter force-readies after one second so an unreachable server
 * cannot block Repo construction. This wrapper must do the same, otherwise a
 * blocked gate would hang every `whenReady()` caller in the application.
 */
const FORCE_READY_MS = 1000;

/** WebSocket close code sent by the server on permission violations, user edits/deletions, or mission archive. */
const POLICY_VIOLATION_CLOSE_CODE = 1008;

/** WebSocket close reason sent by the server when rejecting changes to an archived mission. */
const MISSION_ARCHIVED_CLOSE_REASON = "Mission archived";

/** RFC 6455 WebSocket.OPEN readyState value. */
const WEBSOCKET_READY_STATE_OPEN = 1;

type ConnectionStatusHandler = (status: ConnectionStatus) => void;

/** Three random base-36 characters, the same form as the random part of the repo peer id. */
const randomPeerIdSuffix = () => Math.random().toString(36).slice(2, 5);

export interface VersionGatedNetworkAdapterOptions {
  /** Automerge WebSocket endpoint, without a query string. */
  url: string;
  /** The epoch this page was loaded with. */
  serverEpochUuid: string;
  /**
   * Whether the browser currently has an authenticated AEGIS session. When false, the adapter
   * stays dormant (no WebSocket open or epoch polling) until {@link VersionGatedNetworkAdapter.reconnect}
   * is called after login. Defaults to true.
   */
  initiallyAuthenticated?: boolean;
  /** Called on every Automerge connection status transition. */
  onConnectionStatusChange?: ConnectionStatusHandler;
}

/**
 * Stands in for an epoch that is absent rather than merely different. A missing
 * epoch means one side predates the gate, which is treated exactly like a
 * mismatch: the socket is never opened and the page is sent through a reload.
 */
const MISSING_EPOCH = "(missing)";

/**
 * Wraps the vendor WebSocket adapter and refuses to connect once the server
 * reports a different database epoch than the one this page was loaded with.
 *
 * A page whose epoch is stale is holding in-memory Automerge changes authored
 * against a pre-restart document. Those changes must never reach the server, so
 * the wrapper never delegates to the inner adapter and instead sends the user
 * through a full page reload, which discards all client state (the client Repo
 * has no storage adapter, so nothing survives a reload).
 *
 * Composition rather than a from-scratch adapter keeps the CBOR wire protocol
 * vendor-owned.
 */
export class VersionGatedNetworkAdapter
  extends EventEmitter<NetworkAdapterEvents>
  implements NetworkAdapterInterface
{
  peerId?: PeerId;
  peerMetadata?: PeerMetadata;

  readonly #inner: BrowserWebSocketClientAdapter;
  readonly #serverEpochUuid: string;
  readonly #onConnectionStatusChange?: ConnectionStatusHandler;
  /**
   * The peer id the server sees for the current connection: the repo peer id plus a second random
   * suffix, new for every connection attempt. The server keeps sync state per peer id and, because
   * it never announces documents, does not restart sync for a peer id it has seen before. Reusing
   * the repo peer id after a dropped connection therefore resumed the server's old sync state; if a
   * server sync message had been lost in the closing socket, that state recorded the lost changes as
   * sent, and both sides exchanged sync messages indefinitely without converging.
   */
  #connectionPeerId?: PeerId;
  /** Every connection peer id used by this page, so that none is reused. */
  readonly #usedConnectionPeerIds = new Set<PeerId>();

  /** Guards inner.disconnect() and inner.send(), which assert on peerId/socket. */
  #innerConnectStarted = false;
  /** True between peer-candidate and peer-disconnected. */
  #peerConnected = false;
  /** Set once on an epoch mismatch, policy-violation close, or expired Launchpad session. */
  #blocked = false;
  /** True between connect() and disconnect(); disconnect() must be terminal. */
  #active = false;
  /** False while logged out so the adapter does not retry 401 upgrades every 5 seconds. */
  #authenticated: boolean;
  /**
   * Bumped by every connect(), pause(), reconnect(), and disconnect(). Work started under an
   * earlier lifecycle — a pending epoch or auth fetch above all — compares the generation it
   * captured against this and discards itself when they differ.
   */
  #generation = 0;
  /** Aborts the in-flight epoch fetch, if any, when the lifecycle ends. */
  #abortController?: AbortController;
  #pollId?: ReturnType<typeof setInterval>;
  #ready = false;
  #readyResolver: () => void;
  readonly #readyPromise: Promise<void>;

  constructor(options: VersionGatedNetworkAdapterOptions) {
    super();
    this.#serverEpochUuid = options.serverEpochUuid;
    this.#authenticated = options.initiallyAuthenticated ?? true;
    this.#onConnectionStatusChange = options.onConnectionStatusChange;
    this.#readyPromise = new Promise<void>((resolve) => {
      this.#readyResolver = resolve;
    });

    const separator = options.url.includes("?") ? "&" : "?";
    const url = `${options.url}${separator}serverEpochUuid=${encodeURIComponent(
      options.serverEpochUuid
    )}`;
    this.#inner = new BrowserWebSocketClientAdapter(url, INNER_RETRY_INTERVAL_MS);

    // The vendor adapter discards the WebSocket close code before emitting peer-disconnected.
    // Wrap its onClose handler before connect() attaches it to the WebSocket so a 1008 close
    // triggers a reload instead of leaving local unaccepted Automerge changes in memory.
    const innerWithClose = this.#inner as unknown as {
      onClose?: (event?: { code?: number; reason?: string }) => void;
    };
    const originalInnerOnClose = innerWithClose.onClose;
    if (typeof originalInnerOnClose === "function") {
      innerWithClose.onClose = (event?: { code?: number; reason?: string }) => {
        if (event?.code === POLICY_VIOLATION_CLOSE_CODE) {
          if (!this.#active || this.#blocked) return;
          const currentUrl = window.location.pathname + window.location.search;
          if (event.reason === MISSION_ARCHIVED_CLOSE_REASON) {
            clientLogger.info({
              logId:
                "automergeGate:VersionGatedNetworkAdapter:socketClosedBecauseMissionWasArchivedReloadingPage",
              logValue:
                "The Automerge WebSocket was closed because the mission was archived; reloading the page.",
            });
            this.#blockAndRedirect(currentUrl);
            return;
          }
          clientLogger.warning({
            logId:
              "automergeGate:VersionGatedNetworkAdapter:socketClosedWithPolicyViolationReloadRequired",
            logValue:
              "The Automerge WebSocket was closed with code 1008 (permissions changed or view-only edit rejected); a reload is required.",
          });
          this.#blockAndRedirect(
            `/versionCheck?reason=permissions&returnUrl=${encodeURIComponent(currentUrl)}`
          );
          return;
        }
        originalInnerOnClose(event);
      };
    }

    // Forward only the events the NetworkSubsystem needs. "close" is
    // deliberately never emitted or forwarded: it permanently removes the
    // adapter from the subsystem.
    // Events that arrive while inactive, logged out, or blocked are ignored. inner.disconnect()
    // emits peer-disconnected synchronously, so without this the wrapper would resume polling.
    this.#inner.on("peer-candidate", (payload) => {
      if (!this.#canRun()) return;
      this.#peerConnected = true;
      this.#stopPolling();
      this.#setStatus("connected");
      this.emit("peer-candidate", payload);
    });
    this.#inner.on("peer-disconnected", (payload) => {
      if (!this.#canRun()) return;
      this.#peerConnected = false;
      this.#setStatus("disconnected");
      this.#startPolling();
      this.emit("peer-disconnected", payload);
    });
    this.#inner.on("message", (payload) => {
      if (!this.#canRun()) return;
      // The repo only knows its own peer id, not the per-connection one.
      this.emit("message", { ...payload, targetId: this.peerId } as Message);
    });
  }

  isReady(): boolean {
    return this.#ready;
  }

  whenReady(): Promise<void> {
    return this.#readyPromise;
  }

  connect(peerId: PeerId, peerMetadata?: PeerMetadata): void {
    this.peerId = peerId;
    this.peerMetadata = peerMetadata;
    this.#active = true;
    this.#generation += 1;
    this.#abortController = new AbortController();

    // Force-ready first: a page with no epoch blocks immediately below, and a
    // blocked gate must still satisfy every whenReady() caller.
    setTimeout(() => this.#forceReady(), FORCE_READY_MS);

    // Without an epoch the server would reject the upgrade anyway, so skip the
    // doomed socket and go straight to the reload.
    if (!this.#serverEpochUuid) {
      this.#setStatus("connecting");
      this.#block(MISSING_EPOCH);
      return;
    }

    // While logged out, stay dormant instead of retrying 401 upgrades every 5 seconds.
    if (!this.#authenticated) {
      this.#forceReady();
      this.#setStatus("disconnected");
      return;
    }

    this.#setStatus("connecting");
    this.#connectInner();
    this.#startPolling();
  }

  send(message: Message): void {
    if (!this.#canRun() || !this.#peerConnected) return;
    // The underlying socket can transition to CLOSING/CLOSED before peer-disconnected fires.
    const readyState = (this.#inner as unknown as { socket?: { readyState?: number } }).socket
      ?.readyState;
    if (readyState !== undefined && readyState !== WEBSOCKET_READY_STATE_OPEN) return;
    this.#inner.send({ ...message, senderId: this.#connectionPeerId } as Message);
  }

  disconnect(): void {
    // Deactivate before touching the inner adapter so the peer-disconnected it
    // emits, and any epoch fetch already in flight, are both discarded.
    this.#active = false;
    this.#teardownInner();
  }

  /**
   * Closes the active WebSocket and stops polling while keeping the adapter available to
   * reconnect on a later login (called on logout and rejected login).
   */
  pause(): void {
    if (this.#blocked || !this.#active) return;
    this.#authenticated = false;
    this.#teardownInner();
    this.#setStatus("disconnected");
  }

  /**
   * Re-opens the WebSocket with a fresh handshake and connection peer id so the server
   * authenticates the current `aegis-session` cookie (called on login).
   */
  reconnect(): void {
    if (this.#blocked || !this.#active) return;
    this.#authenticated = true;
    this.#teardownInner();
    this.#abortController = new AbortController();
    this.#setStatus("connecting");
    this.#connectInner();
    this.#startPolling();
  }

  #canRun(): boolean {
    return this.#active && this.#authenticated && !this.#blocked;
  }

  #teardownInner(): void {
    this.#generation += 1;
    this.#abortController?.abort();
    this.#abortController = undefined;
    this.#stopPolling();
    if (this.#innerConnectStarted) {
      this.#inner.disconnect();
      this.#innerConnectStarted = false;
      this.#peerConnected = false;
    }
  }

  /**
   * The inner adapter's own retry timer is effectively disabled, so every
   * (re)connection attempt is driven from here after an epoch check.
   */
  #connectInner(): void {
    if (!this.#canRun() || this.#peerConnected) return;
    if (!this.peerId || !this.#serverEpochUuid) return;
    let connectionPeerId: PeerId;
    do {
      connectionPeerId = `${this.peerId}-${randomPeerIdSuffix()}` as PeerId;
    } while (this.#usedConnectionPeerIds.has(connectionPeerId));
    this.#usedConnectionPeerIds.add(connectionPeerId);
    this.#connectionPeerId = connectionPeerId;
    // The inner adapter asserts that a reconnect uses the peer id it already holds.
    this.#inner.peerId = connectionPeerId;
    this.#innerConnectStarted = true;
    this.#inner.connect(connectionPeerId, this.peerMetadata);
  }

  #startPolling(): void {
    if (!this.#canRun() || this.#pollId) return;
    this.#pollId = setInterval(() => {
      this.#checkEpoch();
    }, POLL_INTERVAL_MS);
  }

  #stopPolling(): void {
    if (!this.#pollId) return;
    clearInterval(this.#pollId);
    this.#pollId = undefined;
  }

  async #checkEpoch(): Promise<void> {
    if (!this.#canRun()) return;
    const generation = this.#generation;

    let serverVersion: AppVersion;
    try {
      const res = await fetch(`/api/v1/version?_=${Date.now()}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
        signal: this.#abortController?.signal,
      });
      if (!res.ok) return;
      serverVersion = (await res.json()) as AppVersion;
    } catch {
      // Server unreachable (down, mid-deploy, proxy error) or the fetch was
      // aborted by disconnect()/pause(). Keep polling; reloading now would land on an error page.
      return;
    }

    // disconnect(), pause(), or reconnect() may have run while the response was in flight.
    if (!this.#canRun() || generation !== this.#generation) return;

    // A server that reports no epoch predates the gate. Treat that exactly like
    // a mismatch rather than waiting for an epoch that will never arrive.
    if (!serverVersion?.serverEpochUuid) {
      this.#block(MISSING_EPOCH);
      return;
    }
    if (serverVersion.serverEpochUuid !== this.#serverEpochUuid) {
      this.#block(serverVersion.serverEpochUuid);
      return;
    }

    // Under nginx, /api/automergeSocket/ requires a valid Launchpad session while /api/v1/version
    // does not. Probe /oauth2/auth before retrying so an expired Launchpad session redirects the
    // browser through Launchpad instead of looping silently in a disconnected state.
    try {
      const authResponse = await fetch("/oauth2/auth", {
        cache: "no-store",
        redirect: "manual",
        signal: this.#abortController?.signal,
      });
      if (!this.#canRun() || generation !== this.#generation) return;
      if (authResponse.status === 401 || authResponse.type === "opaqueredirect") {
        clientLogger.warning({
          logId:
            "automergeGate:VersionGatedNetworkAdapter:launchpadSessionExpiredRedirectingToCurrentUrl",
          logValue:
            "The Launchpad session expired while the Automerge socket was disconnected; redirecting to the current URL to refresh Launchpad authentication.",
        });
        this.#blockAndRedirect(window.location.pathname + window.location.search);
        return;
      }
    } catch {
      return;
    }

    this.#connectInner();
  }

  #blockAndRedirect(url: string): void {
    this.#blocked = true;
    this.#teardownInner();
    this.#setStatus("disconnected");
    window.location.href = url;
  }

  #block(serverEpoch: string): void {
    const pageEpoch = this.#serverEpochUuid || MISSING_EPOCH;
    const reason =
      pageEpoch === MISSING_EPOCH || serverEpoch === MISSING_EPOCH
        ? "An epoch is missing, so this page predates the gate"
        : "The server epoch changed";
    clientLogger.warning({
      logId: "automergeGate:VersionGatedNetworkAdapter:serverEpochMismatchReloadRequired",
      logValue: `${reason}; a reload is required. page epoch: ${pageEpoch}, server epoch: ${serverEpoch}`,
    });

    const currentUrl = window.location.pathname + window.location.search;
    this.#blockAndRedirect(`/versionCheck?returnUrl=${encodeURIComponent(currentUrl)}`);
  }

  #forceReady(): void {
    if (this.#ready) return;
    this.#ready = true;
    this.#readyResolver();
  }

  #setStatus(status: ConnectionStatus): void {
    this.#onConnectionStatusChange?.(status);
  }
}

let activeAutomergeNetworkAdapter: VersionGatedNetworkAdapter | null = null;

/** Registers the app's Automerge network adapter so login and logout can control its connection. */
export const registerAutomergeNetworkAdapter = (
  adapter: VersionGatedNetworkAdapter | null
): void => {
  activeAutomergeNetworkAdapter = adapter;
};

/** Reconnects the Automerge WebSocket so its upgrade handshake carries the current session cookie. */
export const reconnectAutomergeSocket = (): void => {
  activeAutomergeNetworkAdapter?.reconnect();
};

/** Closes the Automerge WebSocket and stops reconnect polling while the user is logged out. */
export const disconnectAutomergeSocket = (): void => {
  activeAutomergeNetworkAdapter?.pause();
};
