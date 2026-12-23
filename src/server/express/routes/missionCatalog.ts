import express from "express";
import type { Request, Response } from "express";
import { emssTokenIsValid, hasPerms } from "utils/permissions";
import { getMissionSummaries } from "server/automerge/missionCatalog";
import { serverLogger } from "utils/logging/serverLogger";
import { asError } from "@emss/utils";

const router = express.Router();
router.get("/", async (req: Request, res: Response) => {
  const user = req.session?.appUser;
  const allMissions = user?.isSuperAdmin || emssTokenIsValid(req.headers["emss-token"] as string);
  const missionIds =
    user?.permissionList?.filter((p) => p.permissions.view).map((p) => p.missionId) ?? [];
  if (!allMissions && !missionIds.length) {
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  try {
    const data = await getMissionSummaries(allMissions ? undefined : missionIds, true);
    res.json({ status: "success", message: "Mission summaries retrieved", data });
  } catch (error) {
    serverLogger.error(
      {
        logId: "api-route:missionCatalog:GET:failedToListMissionSummaries",
        logValue: "Could not list mission summaries",
      },
      asError(error)
    );
    res.status(500).json({ status: "error", message: "Could not list mission summaries" });
  }
});

/**
 * Get one mission's catalog summary, including archived missions. Pages read the archive status
 * here before deciding whether to load the mission document.
 */
router.get("/:missionId", async (req: Request, res: Response) => {
  const missionId = Number(req.params.missionId);
  if (!Number.isInteger(missionId) || missionId <= 0) {
    res.status(400).json({ status: "failure", message: "Invalid mission ID" });
    return;
  }
  if (
    !hasPerms({
      missionId,
      permission: "view",
      appUser: req.session?.appUser,
      emssToken: req.headers["emss-token"] as string,
    })
  ) {
    serverLogger.apiRoute({
      logId: "api-route:missionCatalog:GET:unauthorizedRequestMissingViewPermission",
      logLevel: "warning",
      httpMethod: "GET",
      responseStatus: 401,
      routeName: "missionCatalog",
      appUsername: req.session?.appUser?.username,
      missionId,
      message: "Unauthorized",
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  try {
    const [summary] = await getMissionSummaries([missionId], true);
    if (!summary) {
      res.status(404).json({ status: "failure", message: "Mission summary not found" });
      return;
    }
    res.json({ status: "success", message: "Mission summary retrieved", data: summary });
  } catch (error) {
    serverLogger.error(
      {
        logId: "api-route:missionCatalog:GET:failedToGetSingleMissionSummary",
        logValue: "Could not get mission summary",
        missionId,
      },
      asError(error)
    );
    res.status(500).json({ status: "error", message: "Could not get mission summary" });
  }
});
export default router;
