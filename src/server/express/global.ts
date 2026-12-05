export const globalValues: GlobalValues = {
  socketio: null,
  serverSocketStatus: {
    visitorsData: [],
  },
  orm: null,
  socketInterval: null, // ensures only 1 interval is running
  notificationBannerTimer: null,
  appVersion: null,
  isEmssApiEnabled: true,
  automergeRepo: null,
  automergeNetworkAdapter: null,
  maestroV2: {
    visitorData: {},
    socketio: null,
    docListeners: new Map(),
    docHandles: new Map(),
    evaSubscriptions: new Map(),
  },
  dustV1: {
    visitorData: {},
    socketio: null,
    docListeners: new Map(),
    docHandles: new Map(),
  },
};
