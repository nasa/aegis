import express from "express";
import type { Request, Response, NextFunction } from "express";
import { globalValues } from "server/express/global";
import { buildDebugInfo } from "server/maestro/v2/sockets-maestro-emitters";
import { serverLogger } from "utils/logging/serverLogger";

const router = express.Router();

router.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.session?.appUser?.isSuperAdmin) {
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/", (_req, res) => {
  res.json(buildDebugInfo());
});

router.post("/disconnect", (req: Request, res: Response) => {
  const socketId = req.body?.socketId;
  if (typeof socketId !== "string" || !socketId.trim()) {
    res.status(400).json({ status: "failure", message: "A socket ID is required." });
    return;
  }

  const socket = globalValues.maestroV2.socketio?.sockets.get(socketId);
  if (!socket) {
    res.status(404).json({ status: "failure", message: "Maestro connection not found." });
    return;
  }

  // Disconnect only the Maestro namespace. Its disconnect handler performs mission cleanup.
  socket.disconnect();
  serverLogger.info({
    logId: "api-route:socket/maestroV2:disconnect:disconnectedMaestroClient",
    logValue: "Super admin disconnected a Maestro v2 client",
    appUsername: req.session.appUser.username,
    socketId,
  });
  res.json(buildDebugInfo());
});

export default router;
