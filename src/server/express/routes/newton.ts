import { performance } from "node:perf_hooks";
import type { Request, Response } from "express";
import express from "express";
import { asError } from "@emss/utils";

import { buildTraverseProblem } from "server/newton/v1/convert";
import { getNewtonCoverage } from "server/newton/coverage";
import { newtonHealth } from "server/newton/v1/http-newton";
import {
  NEWTON_BATCH_CONCURRENCY,
  getNewtonTraverseResult,
  isNewtonEnabled,
  mapWithConcurrency,
  submitNewtonTraverse,
} from "server/newton/traverses";
import { serverLogger } from "utils/logging/serverLogger";
import { newtonPlanet } from "utils/newtonInputs";
import { emssTokenIsValid, hasPerms } from "utils/permissions";

import { getAutomergeMissionHandle } from "./missionAutomerge";

const router = express.Router();

export const NEWTON_MAX_WAYPOINTS = 200;
export const NEWTON_MAX_BATCH = 100;

/** Newton's ids are uuids; anything else is refused before it reaches Newton. */
const TRAVERSE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ROUTES: Record<NewtonApiRoute, { routeName: string; httpMethod: "GET" | "POST" }> = {
  postTraverses: { routeName: "newton/traverses", httpMethod: "POST" },
  getTraverses: { routeName: "newton/traverses", httpMethod: "GET" },
  getCoverage: { routeName: "newton/coverage", httpMethod: "GET" },
  health: { routeName: "newton/health", httpMethod: "GET" },
};

/** The `apiRoute` fields every Newton route log shares. */
const routeLogFields = (req: Request, route: NewtonApiRoute, missionId?: number) => ({
  ...ROUTES[route],
  appUsername: req.session?.appUser?.username,
  missionId,
});

class RequestError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number
  ) {
    super(message);
  }
}

const emssToken = (req: Request): string => req.headers["emss-token"] as string;

const missionIdFromRequest = (req: Request): number | undefined => {
  const value = req.query.missionId;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return undefined;
  const missionId = Number(value);
  return Number.isSafeInteger(missionId) && missionId > 0 ? missionId : undefined;
};

function toProblem(planet: Newton.Planet, body: NewtonTraversePostData): Newton.TraverseProblem {
  if (!body || typeof body !== "object" || !Array.isArray(body.waypoints)) {
    throw new RequestError("waypoints must be an array", 400);
  }
  if (body.waypoints.length > NEWTON_MAX_WAYPOINTS) {
    throw new RequestError(`at most ${NEWTON_MAX_WAYPOINTS} waypoints are allowed`, 400);
  }
  if (body.params !== undefined && (typeof body.params !== "object" || body.params === null)) {
    throw new RequestError("params must be an object", 400);
  }
  for (const [name, value] of Object.entries(body.params ?? {})) {
    if (name !== "slopeLimit" && name !== "slopeBufferM") {
      throw new RequestError(`unknown parameter: ${name}`, 400);
    }
    if (value !== null && typeof value !== "number") {
      throw new RequestError(`${name} must be a number`, 400);
    }
  }
  const built = buildTraverseProblem({
    planet,
    waypoints: body.waypoints,
    slopeLimit: body.params?.slopeLimit,
    slopeBufferM: body.params?.slopeBufferM,
  });
  if (built.kind === "invalid") throw new RequestError(built.message, 400);
  return built.problem;
}

function traverseIdsFromQuery(req: Request): string[] {
  const value = req.query.ids;
  const ids = typeof value === "string" && value ? value.split(",") : [];
  if (ids.length === 0 || ids.length > NEWTON_MAX_BATCH) {
    throw new RequestError(`ids must hold 1 to ${NEWTON_MAX_BATCH} traverse ids`, 400);
  }
  if (!ids.every((id) => TRAVERSE_ID.test(id))) throw new RequestError("invalid traverse id", 400);
  return ids;
}

function logRouteError(
  req: Request,
  route: NewtonApiRoute,
  responseStatus: number,
  error: unknown,
  missionId?: number
): void {
  const fields = {
    ...routeLogFields(req, route, missionId),
    logLevel: responseStatus >= 500 ? "error" : "notice",
    responseStatus,
    message: asError(error).message,
    error: responseStatus >= 500 ? asError(error) : undefined,
  } as const;
  // One logId per route, since logIds must be string literals
  switch (route) {
    case "postTraverses":
      serverLogger.apiRoute({
        logId: "api-route:newton/traverses:POST:failedToSubmitNewtonTraverses",
        ...fields,
      });
      return;
    case "getTraverses":
      serverLogger.apiRoute({
        logId: "api-route:newton/traverses:GET:failedToGetNewtonTraverses",
        ...fields,
      });
      return;
    case "getCoverage":
      serverLogger.apiRoute({
        logId: "api-route:newton/coverage:GET:failedToGetNewtonCoverage",
        ...fields,
      });
      return;
    case "health":
      serverLogger.apiRoute({
        logId: "api-route:newton/health:GET:failedNewtonHealthCheck",
        ...fields,
      });
  }
}

const errorStatus = (error: unknown): number =>
  error instanceof RequestError ? error.httpStatus : 500;

const errorMessage = (error: unknown): string =>
  error instanceof RequestError ? error.message : "Newton traverse request failed";

function answerError(
  req: Request,
  res: Response,
  route: NewtonApiRoute,
  error: unknown,
  missionId?: number
) {
  const httpStatus = errorStatus(error);
  res.status(httpStatus).json({ status: "error", message: errorMessage(error) });
  logRouteError(req, route, httpStatus, error, missionId);
}

/**
 * Validates the mission id and the caller's `view` permission on it. Answers and returns
 * null when the request can't go ahead.
 */
function viewableMissionId(
  req: Request,
  res: Response,
  route: NewtonMissionApiRoute
): number | null {
  const missionId = missionIdFromRequest(req);
  if (!missionId) {
    const fields = {
      ...routeLogFields(req, route),
      logLevel: "notice",
      responseStatus: 400,
      message: "Invalid mission ID",
    } as const;
    switch (route) {
      case "postTraverses":
        serverLogger.apiRoute({
          logId: "api-route:newton/traverses:POST:rejectedInvalidMissionId",
          ...fields,
        });
        break;
      case "getTraverses":
        serverLogger.apiRoute({
          logId: "api-route:newton/traverses:GET:rejectedInvalidMissionId",
          ...fields,
        });
        break;
      case "getCoverage":
        serverLogger.apiRoute({
          logId: "api-route:newton/coverage:GET:rejectedInvalidMissionId",
          ...fields,
        });
    }
    res.status(400).json({ status: "error", message: "Invalid mission ID" });
    return null;
  }
  const permitted = hasPerms({
    missionId,
    permission: "view",
    appUser: req.session?.appUser,
    emssToken: emssToken(req),
  });
  if (!permitted) {
    const fields = {
      ...routeLogFields(req, route, missionId),
      logLevel: "warning",
      responseStatus: 401,
      message: "Unauthorized",
    } as const;
    switch (route) {
      case "postTraverses":
        serverLogger.apiRoute({
          logId: "api-route:newton/traverses:POST:unauthorizedRequestMissingViewPermission",
          ...fields,
        });
        break;
      case "getTraverses":
        serverLogger.apiRoute({
          logId: "api-route:newton/traverses:GET:unauthorizedRequestMissingViewPermission",
          ...fields,
        });
        break;
      case "getCoverage":
        serverLogger.apiRoute({
          logId: "api-route:newton/coverage:GET:unauthorizedRequestMissingViewPermission",
          ...fields,
        });
    }
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return null;
  }
  return missionId;
}

/** `viewableMissionId`, then loads the mission. */
async function viewableMission(
  req: Request,
  res: Response,
  route: NewtonMissionDocApiRoute
): Promise<{ missionId: number; mission: Mission } | null> {
  const missionId = viewableMissionId(req, res, route);
  if (!missionId) return null;
  const handle = await getAutomergeMissionHandle(missionId);
  if (!handle) {
    const fields = {
      ...routeLogFields(req, route, missionId),
      logLevel: "notice",
      responseStatus: 404,
      message: `Mission ${missionId} not found`,
    } as const;
    switch (route) {
      case "postTraverses":
        serverLogger.apiRoute({
          logId: "api-route:newton/traverses:POST:missionDocumentNotFound",
          ...fields,
        });
        break;
      case "getCoverage":
        serverLogger.apiRoute({
          logId: "api-route:newton/coverage:GET:missionDocumentNotFound",
          ...fields,
        });
    }
    res.status(404).json({ status: "failure", message: `Mission ${missionId} not found` });
    return null;
  }
  return { missionId, mission: handle.doc() };
}

/** Answers `503` and returns false when Newton isn't configured. */
function newtonEnabled(
  req: Request,
  res: Response,
  route: "postTraverses" | "getTraverses"
): boolean {
  if (isNewtonEnabled()) return true;
  const fields = {
    ...routeLogFields(req, route),
    logLevel: "notice",
    responseStatus: 503,
    message: "Newton is not configured",
  } as const;
  switch (route) {
    case "postTraverses":
      serverLogger.apiRoute({
        logId: "api-route:newton/traverses:POST:rejectedNewtonNotConfigured",
        ...fields,
      });
      break;
    case "getTraverses":
      serverLogger.apiRoute({
        logId: "api-route:newton/traverses:GET:rejectedNewtonNotConfigured",
        ...fields,
      });
  }
  res.status(503).json({ status: "error", message: "Newton is not configured" });
  return false;
}

/** `viewableMissionId` for Newton job polls, which don't need the mission doc. */
function traverseMissionId(req: Request, res: Response, route: "getTraverses"): number | null {
  if (!newtonEnabled(req, res, route)) return null;
  return viewableMissionId(req, res, route);
}

/** `viewableMission`, then checks Newton supports the mission's planet, for building requests. */
async function missionPlanet(
  req: Request,
  res: Response
): Promise<{ missionId: number; planet: Newton.Planet } | null> {
  if (!newtonEnabled(req, res, "postTraverses")) return null;
  const found = await viewableMission(req, res, "postTraverses");
  if (!found) return null;
  const { missionId, mission } = found;
  const planet = newtonPlanet(mission?.planet);
  if (!planet) {
    const message = "Newton doesn't support this mission's planet";
    serverLogger.apiRoute({
      logId: "api-route:newton/traverses:POST:rejectedUnsupportedPlanet",
      ...routeLogFields(req, "postTraverses", missionId),
      logLevel: "notice",
      responseStatus: 400,
      message,
    });
    res.status(400).json({ status: "error", message });
    return null;
  }
  return { missionId, planet };
}

const entryError = (error: unknown) => ({
  status: "error" as const,
  message: errorMessage(error),
  httpStatus: errorStatus(error),
});

const countBy = <T>(items: T[], key: (item: T) => string): string =>
  Object.entries(
    items.reduce<Record<string, number>>((counts, item) => {
      counts[key(item)] = (counts[key(item)] ?? 0) + 1;
      return counts;
    }, {})
  )
    .map(([name, count]) => `${name}=${count}`)
    .join(" ");

/** Submits each request to Newton, which queues, caches and de-duplicates them. */
router.post("/traverses", async (req: Request, res: Response): Promise<void> => {
  const route = "postTraverses";
  let missionId: number;
  try {
    const mission = await missionPlanet(req, res);
    if (!mission) return;
    missionId = mission.missionId;
    const { traverses } = (req.body ?? {}) as NewtonTraverseBatchPostData;
    if (
      !Array.isArray(traverses) ||
      traverses.length === 0 ||
      traverses.length > NEWTON_MAX_BATCH
    ) {
      throw new RequestError(`traverses must hold 1 to ${NEWTON_MAX_BATCH} entries`, 400);
    }
    const startedAt = performance.now();
    const data = await mapWithConcurrency(
      traverses,
      NEWTON_BATCH_CONCURRENCY,
      async (body): Promise<NewtonTraverseSubmitResponse> => {
        try {
          return await submitNewtonTraverse(toProblem(mission.planet, body));
        } catch (error) {
          if (!(error instanceof RequestError)) logRouteError(req, route, 500, error, missionId);
          return entryError(error);
        }
      }
    );
    serverLogger.debug({
      logId: "newton:postTraverses:submittedNewtonTraverses",
      missionId,
      logValue: `Submitted ${data.length} Newton traverses > ${countBy(data, (entry) => entry.data?.reuse ?? `error_${entry.httpStatus}`)} in ${(performance.now() - startedAt).toFixed(1)} ms`,
    });
    res.status(200).json({ status: "success", message: "Newton traverses", data });
  } catch (error) {
    answerError(req, res, route, error, missionId);
  }
});

/** Newton's jobs by id, `?ids=a,b`. `raw=1` adds Newton's unsimplified paths. */
router.get("/traverses", async (req: Request, res: Response): Promise<void> => {
  const route = "getTraverses";
  let missionId: number;
  try {
    missionId = traverseMissionId(req, res, route);
    if (!missionId) return;
    const ids = traverseIdsFromQuery(req);
    const raw = req.query.raw === "1";
    const data = await mapWithConcurrency(ids, NEWTON_BATCH_CONCURRENCY, (id) =>
      getNewtonTraverseResult(id, raw)
    );
    res.status(200).json({ status: "success", message: "Newton traverses", data });
  } catch (error) {
    answerError(req, res, route, error, missionId);
  }
});

/**
 * Whether Newton has a slope map over the mission's area. "No" answers are `200` with
 * `supported: false`; a Newton outage is `503`.
 */
router.get("/coverage", async (req: Request, res: Response): Promise<void> => {
  const route = "getCoverage";
  let missionId: number;
  try {
    const found = await viewableMission(req, res, route);
    if (!found) return;
    missionId = found.missionId;
    const planet = newtonPlanet(found.mission?.planet);
    const unsupported = (reason: NewtonCoverageReason): NewtonCoverage => ({
      supported: false,
      reason,
      planet,
      probedBy: null,
      maps: [],
    });
    const answer = (data: NewtonCoverage) => {
      res.status(200).json({ status: "success", message: "Newton coverage", data });
    };
    if (!isNewtonEnabled()) {
      answer(unsupported("disabled"));
      return;
    }
    if (!planet) {
      answer(unsupported("unsupported_planet"));
      return;
    }
    const result = await getNewtonCoverage(missionId, found.mission, planet);
    if (result.kind === "unavailable") {
      res.status(503).json({ status: "error", message: "Newton is unavailable" });
      logRouteError(req, route, 503, new Error(result.message), missionId);
      return;
    }
    answer(result.coverage);
  } catch (error) {
    answerError(req, res, route, error, missionId);
  }
});

/** Not tied to a mission, so only for super admins and `EMSS_TOKEN`. */
router.get("/health", async (req: Request, res: Response): Promise<void> => {
  if (!emssTokenIsValid(emssToken(req)) && !req.session?.appUser?.isSuperAdmin) {
    serverLogger.apiRoute({
      logId: "api-route:newton/health:GET:unauthorizedRequestNotSuperAdmin",
      ...routeLogFields(req, "health"),
      logLevel: "warning",
      responseStatus: 401,
      message: "Unauthorized",
    });
    res.status(401).json({ status: "failure", message: "Unauthorized" });
    return;
  }
  try {
    const enabled = isNewtonEnabled();
    const health = enabled ? await newtonHealth() : null;
    const report: NewtonHealthReport = {
      enabled,
      newton: health?.kind === "ok" ? health.data : null,
      newtonError: !health
        ? null
        : health.kind === "ok"
          ? null
          : health.kind === "rejected"
            ? health.error.message
            : health.message,
    };
    res.status(200).json({ status: "success", message: "Newton health", data: report });
  } catch (error) {
    res.status(500).json({ status: "error", message: "Newton health check failed" });
    logRouteError(req, "health", 500, error);
  }
});

export default router;
