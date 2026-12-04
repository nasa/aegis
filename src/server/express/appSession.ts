import "utils/loadEnv";
import cookieSession from "cookie-session";

const sessionPassword = process.env.SESSION_PASSWORD;
// cookie-session accepts an undefined or empty key and then fails or signs with an empty secret
if (!sessionPassword) {
  throw new Error("SESSION_PASSWORD must be set to sign the aegis-session cookie");
}

/** Signed `aegis-session` cookie middleware shared by the REST API, Socket.IO, and the Automerge WebSocket upgrade. */
export const appSession = cookieSession({
  name: "aegis-session",
  keys: [sessionPassword],
  maxAge: 24 * 60 * 60 * 1000 * 365, // 1 year
  // Browsers do not preflight WebSocket upgrades, so do not send the session on cross-site requests
  sameSite: "lax",
});
