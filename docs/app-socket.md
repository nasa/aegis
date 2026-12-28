# Shared app socket (default Socket.IO namespace)

Each AEGIS browser tab opens exactly one Socket.IO connection to the default namespace (`/`) on
path `/api/socket`. It is shared by every page and stays open across in-app navigation.

## Client

- `getClientSocket()` (`utils/clientSocketHelpers.ts`) lazily creates the socket with
  `createClientSocket(window.location.origin)` and returns the same instance afterward. The socket
  uses `multiplex: false`, so it owns its connection and is not shared with the Maestro or DUST
  namespace sockets that the admin pages open on the same origin.
- The server reads the `aegis-session` cookie once, from the connection handshake. Login and
  logout on the home page therefore call `reconnectClientSocket()` after updating the store, which
  disconnects and reconnects the socket so the next handshake carries the new cookie. For the
  Automerge WebSocket, successful login calls `reconnectAutomergeSocket()`, while logout and a
  rejected login call `disconnectAutomergeSocket()` so logged-out tabs do not retry 401 upgrades.
  An error response leaves both sockets unchanged. Other tabs keep the session their socket
  connected with until they reconnect.
- Apart from `reconnectClientSocket`, every consumer attaches named handlers and removes only those
  handlers on unmount. Never call `socket.off(event)` without a handler, `removeAllListeners()`,
  or `disconnect()` on this socket.
- Consumers:
  - `SocketClient` (`components/page/socketClient.tsx`), mounted once in `App.tsx`. Calls
    `attachSocketListeners`, which handles connection status, `version` (redirects to
    `/versionCheck` on mismatch, except when already on that page), `statusFromServer`, and the
    visitor messages below.
  - `NotificationBannerBar`: `bannersChanged` and manager `reconnect`.
  - The mission page and dashboard: `missionArchived` and `missionUnarchived` (payload: mission id).
    When `missionArchived` matches the page's mission, the page shows the archived message and
    reloads the page if the document had been loaded so in-memory Automerge state is discarded. When
    `missionUnarchived` matches and the page is showing the archived message, the page reloads.
  - Admin pages `serverSocketStatus`, `maestroV2`, `dustV1`: after `isLoggedIn()` confirms a super
    admin, call `joinInspectorRoom`, which sends `inspectorJoin` now (if connected) and on every
    reconnect, and sends `inspectorLeave` on cleanup. It reports `connected` only when the
    server's acknowledgement accepts the join, and calls `onInspectorJoinRejected` (the pages
    navigate to `/`) when it does not. It reports `reconnecting` on manager `reconnect_attempt`
    and `failed` only on `reconnect_failed`, matching the app-wide connection status.
- `attachSocketListeners` and `joinInspectorRoom` run their connect handler immediately when the
  socket is already connected, since a shared socket may connect before a page mounts.

## Visitor messages

| Event               | Payload           | Server effect                                                 |
| ------------------- | ----------------- | ------------------------------------------------------------- |
| `visitorJoin`       | `VisitorJoinData` | Adds or updates the visitor's identity. Does not join a room. |
| `visitorPageChange` | `VisitorPageData` | Records the page; moves the socket between mission rooms.     |
| `inspectorJoin`     | ack (optional)    | Joins the `inspector` room; super-admin session only.         |
| `inspectorLeave`    | —                 | Leaves the `inspector` room.                                  |

- On every `connect` (including reconnects) the client sends `visitorJoin` and then
  `visitorPageChange`, because the server drops the visitor and its rooms on disconnect.
- While connected, `SocketClient` sends `visitorJoin` again when `user.appUser` or
  `user.launchpadUser` changes, and `visitorPageChange` when the page data changes. Nothing is
  emitted while disconnected, so no stale messages are queued for replay.
- `getVisitorPageData(pathname, missionPerms)` builds the page data. `page` is one of `home`,
  `mission`, `dashboard`, `admin`, `versionCheck`, `other`. `missionId` and `permission` are set
  only on `/mission/:id` and `/dashboard/:id`, and only once `missionPerms.missionId` matches the
  route's mission, so a visitor is never counted with another mission's permission.
- The server re-sends a `visitorJoin` without resetting page, mission, or `connectedAt`.
- After `visitorPageChange` joins a mission room, the server reads the mission's catalog row. If
  the mission is archived, it sends `missionArchived` to that socket while keeping it in the room so
  admin visitor presence still shows who is on the archived link and unarchiving can notify them.
  Archiving sends `missionArchived` to everyone in the room; unarchiving sends `missionUnarchived`.
  The same emit also goes to the `inspector` room, and the admin visitors page fetches
  `GET /api/v1/missionCatalog` again on either event to update its "Archived" badges.

## HTTP server (`server/express/httpServer.ts`)

- `createHttpServerWithSocketIo(app)` creates the http server with the Express app as its request
  listener and then attaches Socket.IO. Socket.IO only hides listeners that exist when it
  attaches, so Express must not be added later with `server.on("request", app)`. If it is,
  Express also receives plain HTTP requests to `/api/socket`, such as
  `GET /api/socket/?EIO=4&transport=polling`. Socket.IO has already answered those with 400, so
  Express throws `ERR_HTTP_HEADERS_SENT` and the API process exits. This crashed prod and gold on
  2026-11-24.
- nginx rejects any `/api/socket/` request without `Upgrade: websocket` with a 400, as a second
  layer of protection (`docker/nginx/root/etc/nginx/nginx.conf`).
- The default namespace runs the same `appSession` cookie-session middleware as the REST API
  (`server/express/appSession.ts`) as Socket.IO namespace middleware, so handlers can read
  `socket.request.session`. The Maestro and DUST namespaces use tokens and do not run it. The
  middleware gets a response object that discards headers: cookie-session reads the cookie
  lazily, after the upgrade response was sent, and writes a `Set-Cookie` header to clear an
  invalid signature. Engine.IO's own upgrade response (`socketio.engine.use`) throws on that
  write, which exited the API process for any client that sent an invalid `aegis-session.sig`.
- `appSession` throws at import when `SESSION_PASSWORD` is unset or empty, and sets
  `sameSite: "lax"` because browsers do not preflight WebSocket upgrades.

## Server (`server/express/sockets.ts`)

- `visitorsData` holds one `VisitorData` per connected tab, including tabs not on a mission
  (`missionId: null`). Mission editor/viewer counts and the 10 s `statusFromServer` heartbeat
  consider only entries with a `missionId`. The mission catalog keeps a mission document loaded
  while any entry has that `missionId`.
- `visitorJoin` and `visitorPageChange` payloads are not otherwise validated. Each handler,
  `disconnect`, and the heartbeat interval catch errors and log them through `serverLogger`, so a
  malformed payload cannot crash the server; a missing `missionId` is treated as no mission. Page
  changes that arrive before `visitorJoin` are logged and ignored.
- `visitorPageChange` accepts only a positive integer `missionId` or null; any other value is
  logged and the page change is ignored. Mission rooms are named `mission:<id>`, so a mission room
  can never be the `inspector` room or a socket id room. A socket is in at most one mission room:
  on a mission change it leaves the old room and both rooms get a fresh `statusFromServer`.
- `inspectorJoin` joins the `inspector` room only when the handshake session's `appUser.id`
  belongs to a persisted super-admin user in `App_User_db`. Otherwise it logs
  `socket:inspectorJoin:rejectedSocketWithoutSuperAdminSession`. Either way it answers the
  optional acknowledgement with whether the socket joined. Membership is checked only on join, so
  editing or deleting users through `/api/v1/appUsers` calls `removeRevokedUsersFromInspectorRoom`,
  which removes those users' inspector sockets when the persisted row is gone or no longer a super
  admin. The client is not notified; it stops receiving `inspectorUpdate`.
- `disconnect` removes the visitor and, if it was on a mission, updates that room's counts.
- Every visitor change emits `inspectorUpdate` to the `inspector` room. The admin socket status
  page groups visitors by mission (editors / viewers) plus a "Not on a mission" group, and shows
  each visitor's page.

## Tests

- `tests/vitest/utils/clientSocketHelpers.test.ts` — `getVisitorPageData`, connect/reconnect
  messages, handler cleanup, `joinInspectorRoom`, `reconnectClientSocket`, `multiplex: false`.
- `tests/vitest/express/sockets.test.ts` — server visitor handlers, room moves, malformed payloads,
  invalid mission ids, `inspectorJoin` authorization, removal of revoked inspector sockets.
- `tests/vitest/express/socketIoHttpServer.test.ts` — a plain HTTP polling request to
  `/api/socket` gets a 400 from Socket.IO, never reaches Express, and the server keeps serving;
  `inspectorJoin` with real signed, forged, invalid-signature and cleared session cookies; mission
  room names over a real connection.
- `tests/vitest-browser/behavior/homeLoginSocketReconnect.browser.test.tsx` — home page login and
  logout reconnect the shared Socket.IO and Automerge sockets.
