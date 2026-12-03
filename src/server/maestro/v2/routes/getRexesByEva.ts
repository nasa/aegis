import type { Request, Response } from "express";
import type { Query } from "express-serve-static-core";

import express from "express";

import { emssTokenIsValid } from "utils/permissions";
import { serverLogger } from "utils/logging/serverLogger";
import { asError } from "@emss/utils";
import { getAutomergeMissions } from "../../../express/routes/missionAutomerge";

/** used in getRexesByEva maestro route */
export type RefRex = {
  uuid: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  isRunning: boolean;
};

const router = express.Router();

const parseQuery = (query: Query) => {
  const { evaUuid, missionId } = query;
  const queryObj = {
    evaUuid: evaUuid ? (evaUuid as string) : undefined,
    missionId: missionId ? parseInt(missionId as string) : undefined,
  };
  return queryObj;
};

// Used by Maestro to get all REX executions for a given as-planned EVA
router.get("/", async (req: Request, res: Response): Promise<void> => {
  const queryObj = parseQuery(req.query);
  const emssToken = req.headers["emss-token"] as string;

  // Check if user has EMSS permissions
  const viewPermissions = emssTokenIsValid(emssToken);

  if (!viewPermissions) {
    serverLogger.apiRoute({
      logId: "api-route:emss/getRexesByEva:GET:unauthorizedRequestMissingViewPermission",
      logLevel: "warning",
      httpMethod: "GET",
      responseStatus: 401,
      routeName: "emss/getRexesByEva",
      message: "Unauthorized access attempt",
      uuids: [queryObj.evaUuid],
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }

  // validate inputs
  if (!queryObj.evaUuid) {
    serverLogger.apiRoute({
      logId: "api-route:emss/getRexesByEva:GET:rejectedMissingEvaUuid",
      logLevel: "notice",
      httpMethod: "GET",
      responseStatus: 400,
      routeName: "emss/getRexesByEva",
      message: "No EVA uuid given",
    });
    res.status(400).json({ status: "failure", message: "No EVA uuid given" });
    return;
  }

  if (!queryObj.missionId || isNaN(queryObj.missionId)) {
    serverLogger.apiRoute({
      logId: "api-route:emss/getRexesByEva:GET:rejectedInvalidMissionId",
      logLevel: "notice",
      httpMethod: "GET",
      responseStatus: 400,
      routeName: "emss/getRexesByEva",
      message: "Invalid mission ID",
    });
    res.status(400).json({ status: "error", message: "Invalid mission ID" });
    return;
  }

  try {
    const refRexes = await getRexesByEva(queryObj.evaUuid, queryObj.missionId);
    res.status(200).json({
      status: "success",
      message: `Rexes retrieved`,
      data: refRexes,
    });
  } catch (e) {
    serverLogger.apiRoute({
      logId: "api-route:emss/getRexesByEva:GET:failedToGetRexesByEva",
      logLevel: "error",
      httpMethod: "GET",
      responseStatus: 500,
      routeName: "emss/getRexesByEva",
      message: "Error getting rexes",
      uuids: [queryObj.evaUuid],
      error: asError(e),
    });
    res.status(500).json({ status: "error", message: `Error getting rexes ${e}` });
  }
});

/**
 * Find every REX for a given as-planned EVA.
 * Filter out rexes that have a maestroEventId.
 */
export async function getRexesByEva(
  asPlannedEvaUuid: string,
  missionId: number
): Promise<RefRex[]> {
  const mission = (await getAutomergeMissions([missionId]))[0];
  if (!mission) return [];

  const asPlannedEva = mission.evas?.[asPlannedEvaUuid];
  if (!asPlannedEva) return [];

  const relatedEvaUuids = Object.values(mission.evas || {})
    .filter((e) => e.refUuid === asPlannedEva.refUuid)
    .map((e) => e.uuid);

  const matchingRexes = Object.values(mission.rexes || {}).filter(
    (r) => relatedEvaUuids.includes(r.evaUuid) && !r.maestroEventId
  );

  return matchingRexes.map((rex) => ({
    uuid: rex.uuid,
    name: rex.name,
    createdAt: rex.createdAt,
    updatedAt: rex.updatedAt,
    isRunning: rex.isRunning,
  }));
}

export default router;
