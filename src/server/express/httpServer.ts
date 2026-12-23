import type { RequestListener, Server as HttpServer } from "http";
import type { Request, Response } from "express";
import { createServer } from "http";
import { appSession } from "./appSession";
import type { DefaultEventsMap } from "socket.io";
import { Server as SocketServer } from "socket.io";

/**
 * Express must be passed to createServer before Socket.IO attaches: Socket.IO only forwards
 * non-/api/socket requests to listeners that exist at attach time. See docs/app-socket.md.
 */
export const createHttpServerWithSocketIo = (
  requestHandler: RequestListener
): { server: HttpServer; socketio: GlobalValues["socketio"] } => {
  const server = createServer(requestHandler);
  const socketio = new SocketServer<
    ClientToServerEvents,
    ServerToClientEvents,
    DefaultEventsMap,
    {}
  >(server, {
    transports: ["websocket"],
    path: "/api/socket",
    addTrailingSlash: false,
    // Reduce ping interval and timeout from Socket.IO defaults
    // to detect dead connections within ~10s
    pingInterval: 5000,
    pingTimeout: 5000,
    // Engine.IO destroys unhandled upgrades that write nothing within destroyUpgradeTimeout
    // (default 1s). Automerge upgrades run an async database lookup before writing 101, so give
    // them headroom under load while still cleaning up unknown upgrade paths.
    destroyUpgradeTimeout: 10_000,
  });
  // Default-namespace handlers read the same signed app session as the REST API. The Maestro and
  // DUST namespaces authenticate with tokens and do not use it.
  socketio.use((socket, next) => {
    // cookie-session reads the cookie when a handler first reads req.session, which is after the
    // upgrade response was sent, and may then set a header (for example, to clear an invalid
    // signature). Engine.IO's upgrade response throws on that, so give each socket a response
    // that discards headers.
    const headerDiscardingResponse = {
      getHeader: (): undefined => undefined,
      setHeader: (): void => {},
      writeHead: (): void => {},
    } as unknown as Response;
    appSession(socket.request as Request, headerDiscardingResponse, () => next());
  });
  return { server, socketio };
};
