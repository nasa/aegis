import cookieSession from "cookie-session";

/** Signed `aegis-session` cookie middleware shared by the REST API and Socket.IO. */
export const appSession = cookieSession({
  name: "aegis-session",
  keys: [process.env.SESSION_PASSWORD],
  maxAge: 24 * 60 * 60 * 1000 * 365, // 1 year
});
