import { v4 as uuidv4 } from "uuid";

import { getMissionDocHandle } from "client/automergeDocHandles";
import {
  getNewtonCoverage,
  getNewtonTraverses,
  isNewtonTraverseFinished,
  newtonPollDelayMs,
  postNewtonTraverses,
} from "http-client/newton";
import { updateMapDirective } from "store/map";
import {
  addPathPlan,
  coverageCheckStarted,
  coverageReceived,
  newtonUnreachable,
  pathPlanIdle,
  pathPlanRequestFailed,
  pathPlanRequestStarted,
  pathPlanResultReceived,
  pathPlanSubmitted,
  removePathPlan,
  setPathPlanInputs,
  setSelectedPathPlanUuid,
} from "store/pathPlanner";
import { isRetryableStatus } from "utils/fetch-with-timeout";
import { getAccurateNow } from "utils/formatting";
import { clientLogger } from "utils/logging/clientLogger";
import { newtonInputSignature, newtonPlanet } from "utils/newtonInputs";
import {
  NEWTON_UNREACHABLE_ERROR,
  pathLengthMeters,
  pathPlanErrorFromResponse,
  pathPlanErrorFromResult,
} from "utils/pathPlanner";

import appCreateAsyncThunk from "./thunkUtil";

import type { AppDispatch } from "utils/useAppDispatch";
import type { RootState } from "store";

/** Slope limit (degrees) for new plans; always sent, so Newton's own default never applies. */
export const NEWTON_DEFAULT_SLOPE_LIMIT = 20;
/** Points closer than this are not sent. */
export const NEWTON_TOOL_MIN_DISTANCE_M = 1;
/** Waits before retrying a request Newton didn't answer; then the tool greys out. */
const RETRY_DELAYS_MS = [2_000, 4_000] as const;
/** Re-posts when Newton no longer knows a job. */
const MAX_RESUBMITS = 3;

const PLAN_COLORS = ["#ff8c42", "#4ecdc4", "#c77dff", "#f9c74f", "#43aa8b", "#f94144"];

type PlanRuntime = {
  inFlight: boolean;
  /** Inputs changed while a request was in flight; request again when it settles. */
  dirty: boolean;
  /** Ends the current poll or retry wait early. */
  wake?: () => void;
};

// Module state, keyed by plan uuid. `generation` invalidates every timer and loop on reset.
const runtimes = new Map<string, PlanRuntime>();
let generation = 0;
const isCurrentGeneration = (value: number) => value === generation;

const runtimeFor = (uuid: string): PlanRuntime => {
  let runtime = runtimes.get(uuid);
  if (!runtime) {
    runtime = { inFlight: false, dirty: false };
    runtimes.set(uuid, runtime);
  }
  return runtime;
};

/** Waits `ms`, or less if the plan's inputs change or it is removed. */
const wait = (runtime: PlanRuntime, ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      if (runtime.wake === done) runtime.wake = undefined;
      resolve();
    }
    runtime.wake = done;
  });

const entryOf = <T>(entries: NewtonEntryResponse<T>[]): NewtonEntryResponse<T> => entries[0];

/** Stops every request loop and timer; called on store reset. */
export function stopPathPlanner(): void {
  generation++;
  for (const runtime of runtimes.values()) runtime.wake?.();
  runtimes.clear();
}

const findPlan = (state: RootState, uuid: string) =>
  state.pathPlanner.plans.find((plan) => plan.uuid === uuid);

/** A Newton request or coverage check went unanswered; nothing is sent until coverage answers. */
const isNewtonDown = (state: RootState): boolean => state.pathPlanner.coverage.status === "error";

/** The signature for a plan's current inputs, or null when Newton can't plan it. */
function planSignature(
  plan: PathPlan,
  mission: Pick<Mission, "planet"> | undefined
): { signature: string; waypoints: AEGISPoint[] } | null {
  const planet = newtonPlanet(mission?.planet);
  if (!planet) return null;
  const waypoints = plan.points;
  return { signature: newtonInputSignature(planet, waypoints, plan.params), waypoints };
}

/** Stops waiting on the plan's old inputs, so its next run starts at once. */
const wakePathPlan = (uuid: string) => runtimes.get(uuid)?.wake?.();

/** Requests the plan's current inputs now. */
function requestPathPlan(dispatch: AppDispatch, uuid: string): void {
  wakePathPlan(uuid);
  dispatch(thunkRunPathPlanRequest({ uuid }));
}

/**
 * Submits the plan's inputs to Newton, then polls the job until it finishes. At most one runs
 * per plan; a change while it runs marks the plan dirty, the run stops using its job, and it
 * runs again for the latest inputs. Only a response for the latest inputs is kept, so an
 * older request that lands late never replaces a newer one's path.
 */
export const thunkRunPathPlanRequest = appCreateAsyncThunk<{ uuid: string }>(
  "pathPlanner/runRequest",
  async ({ uuid }, { dispatch, getState }) => {
    const runtime = runtimeFor(uuid);
    if (runtime.inFlight) {
      runtime.dirty = true;
      return;
    }
    const runGeneration = generation;
    const handle = getMissionDocHandle();
    const stillWanted = (signature: string) => {
      if (runGeneration !== generation || getMissionDocHandle() !== handle) return false;
      const plan = findPlan(getState(), uuid);
      return !!plan && plan.request.inputSignature === signature;
    };

    runtime.inFlight = true;
    try {
      do {
        runtime.dirty = false;
        const plan = findPlan(getState(), uuid);
        const mission = handle?.doc();
        if (!plan || !mission) return;

        if (isNewtonDown(getState())) {
          dispatch(
            pathPlanRequestFailed({
              uuid,
              inputSignature: plan.request.inputSignature,
              error: NEWTON_UNREACHABLE_ERROR,
            })
          );
          return;
        }

        const planned = planSignature(plan, mission);
        if (!planned) {
          dispatch(pathPlanIdle(uuid));
          dispatch(
            pathPlanRequestFailed({
              uuid,
              inputSignature: null,
              error: {
                message: "This mission's planet isn't supported by Newton",
                retryable: false,
                blockedWaypoints: [],
              },
            })
          );
          return;
        }
        if (!(pathLengthMeters(plan.points, mission.planet) >= NEWTON_TOOL_MIN_DISTANCE_M)) {
          dispatch(pathPlanIdle(uuid));
          continue;
        }

        const { signature, waypoints } = planned;
        const missionId = mission.id;
        dispatch(pathPlanRequestStarted({ uuid, inputSignature: signature }));
        let traverseId: string | null = null;
        let polls = 0;
        let retries = 0;
        let resubmits = 0;
        const retryOrFail = async (response: NewtonEntryResponse<unknown>): Promise<boolean> => {
          let error: PathPlanError;
          if (isRetryableStatus(response.httpStatus) && retries < RETRY_DELAYS_MS.length) {
            await wait(runtime, RETRY_DELAYS_MS[retries++]);
            if (!isNewtonDown(getState())) return true;
            // Another plan found Newton down meanwhile.
            error = NEWTON_UNREACHABLE_ERROR;
          } else {
            error = pathPlanErrorFromResponse(response);
          }
          if (error.unreachable) dispatch(newtonUnreachable());
          dispatch(pathPlanRequestFailed({ uuid, inputSignature: signature, error }));
          return false;
        };

        while (stillWanted(signature) && !runtime.dirty) {
          if (!traverseId) {
            const response = await postNewtonTraverses(missionId, [
              { waypoints, params: plan.params },
            ]).then(entryOf);
            if (!stillWanted(signature) || runtime.dirty) break;
            if (response.status !== "success" || !response.data) {
              if (await retryOrFail(response)) continue;
              break;
            }
            traverseId = response.data.traverseId;
            dispatch(pathPlanSubmitted({ uuid, inputSignature: signature, traverseId }));
            continue;
          }

          const response = await getNewtonTraverses(missionId, [traverseId]).then(entryOf);
          if (!stillWanted(signature) || runtime.dirty) break;
          if (response.status !== "success" || !response.data) {
            if (response.httpStatus === 404 && resubmits < MAX_RESUBMITS) {
              // Newton no longer has the job: submit again.
              resubmits++;
              traverseId = null;
              continue;
            }
            if (await retryOrFail(response)) continue;
            break;
          }

          retries = 0;
          const result = response.data;
          dispatch(
            pathPlanResultReceived({ uuid, result: { ...result, inputSignature: signature } })
          );
          if (isNewtonTraverseFinished(result)) {
            const error = pathPlanErrorFromResult(result);
            if (error) dispatch(pathPlanRequestFailed({ uuid, inputSignature: signature, error }));
            break;
          }
          await wait(runtime, newtonPollDelayMs(polls++));
        }
      } while (runtime.dirty && isCurrentGeneration(runGeneration));
    } finally {
      if (runGeneration === generation) runtime.inFlight = false;
    }
  }
);

/** The inputs Newton coverage depends on; a change means checking again. */
export const newtonCoverageKey = (
  mission: Pick<Mission, "id" | "demFilePath" | "planet" | "landerLocation">
): string =>
  JSON.stringify([
    mission.id,
    mission.demFilePath ?? "",
    mission.planet ?? null,
    mission.landerLocation?.lat ?? null,
    mission.landerLocation?.lng ?? null,
  ]);

/** How often to check again that Newton still answers. */
export const NEWTON_COVERAGE_RECHECK_MS = 60_000;
/**
 * Once Newton stops answering, check again after 30–60 s. Each tab picks its own delay, so tabs
 * don't all hit a restarting Newton at once.
 */
export const NEWTON_COVERAGE_RETRY_MIN_MS = 30_000;
export const NEWTON_COVERAGE_RETRY_JITTER_MS = 30_000;
export const newtonCoverageRetryMs = (random: number = Math.random()): number =>
  NEWTON_COVERAGE_RETRY_MIN_MS + Math.floor(random * NEWTON_COVERAGE_RETRY_JITTER_MS);

let coverageCheckInFlight = false;

/**
 * Checks Newton coverage for the mission, unless this key is already checked or checking.
 * `recheck` asks again for a key that has an answer, keeping that answer until the new one.
 */
export const thunkCheckNewtonCoverage = appCreateAsyncThunk<{
  missionId: number;
  key: string;
  recheck?: boolean;
}>(
  "pathPlanner/checkCoverage",
  async ({ missionId, key, recheck = false }, { dispatch, getState }) => {
    const current = getState().pathPlanner.coverage;
    const answered = current.key === key && current.status !== "idle";
    if (answered && current.status === "checking") return;
    if (answered && current.status === "ready" && !recheck) return;
    if (answered && coverageCheckInFlight) return;
    if (!answered) dispatch(coverageCheckStarted(key));
    const wasDown = isNewtonDown(getState());
    coverageCheckInFlight = true;
    let coverage: NewtonCoverage | null = null;
    try {
      const response = await getNewtonCoverage(missionId);
      if (response.status === "success" && response.data) coverage = response.data;
    } catch (error) {
      clientLogger.warning({
        logId: "pathPlanner:thunkCheckNewtonCoverage:coverageCheckFailed",
        logValue: `Newton coverage check failed for mission ${missionId}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      coverageCheckInFlight = false;
    }
    dispatch(coverageReceived({ key, coverage }));
    if (!wasDown || !coverage?.supported || isNewtonDown(getState())) return;
    // Newton is back: plan again whatever it didn't answer.
    for (const plan of getState().pathPlanner.plans) {
      if (plan.request.error?.unreachable) dispatch(thunkRetryPathPlan({ uuid: plan.uuid }));
    }
  }
);

export const thunkAddPathPlan = appCreateAsyncThunk<void>(
  "pathPlanner/add",
  async (__, { dispatch, getState }) => {
    // A new plan replaces the source features a live Modify may hold; end any edit first.
    if (getState().map.mapDirective) dispatch(updateMapDirective(null));

    let path: AEGISPoint[] = getState().map.measureInitialCoords;
    if (!path || path.length < 2) {
      const lander = getMissionDocHandle()?.doc()?.landerLocation;
      const lat = lander?.lat ?? 0;
      const lng = lander?.lng ?? 0;
      path = [
        { lat, lng: lng - 0.003 },
        { lat, lng: lng + 0.003 },
      ];
    }

    const uuid = uuidv4();
    const count = getState().pathPlanner.plans.length;
    dispatch(
      addPathPlan({
        uuid,
        createdAt: getAccurateNow().toISOString(),
        color: PLAN_COLORS[count % PLAN_COLORS.length],
        points: [path[0], path[path.length - 1]],
        params: { slopeLimit: NEWTON_DEFAULT_SLOPE_LIMIT },
        request: {
          status: "idle",
          inputSignature: null,
          traverseId: null,
          result: null,
          pathResult: null,
          error: null,
        },
      })
    );
    dispatch(setSelectedPathPlanUuid(uuid));
    // New plans open in Edit Points on Map, as the panel's Edit button would.
    if (!isNewtonDown(getState())) {
      dispatch(updateMapDirective({ uuid, mapItemType: "pathPlan", mapAction: "editPolyline" }));
    }
    // Plan the starting points without waiting for an edit.
    requestPathPlan(dispatch, uuid);
  }
);

const samePoints = (a: readonly AEGISPoint[], b: readonly AEGISPoint[]) =>
  a.length === b.length && a.every((point, i) => point.lat === b[i].lat && point.lng === b[i].lng);

/**
 * Called with the whole line (start, midpoints, goal) on every drag tick as a `preview`, and
 * on `modifyend`. Only `modifyend` sends a request, so a drag sends one request.
 */
export const thunkUpdatePathPlanPoints = appCreateAsyncThunk<{
  uuid: string;
  path: AEGISPoint[];
  preview?: boolean;
}>("pathPlanner/updatePoints", async ({ uuid, path, preview = false }, { dispatch, getState }) => {
  const plan = findPlan(getState(), uuid);
  if (!plan || path.length < 2) return;
  const moved = !samePoints(plan.points, path);
  if (moved) {
    const points = path.map((point) => ({ lat: point.lat, lng: point.lng }));
    dispatch(setPathPlanInputs({ uuid, points }));
  }
  if (preview) {
    if (moved) wakePathPlan(uuid);
    return;
  }
  // The last preview tick may already hold these points; request them unless they're planned.
  if (moved || findPlan(getState(), uuid).request.status === "editing")
    requestPathPlan(dispatch, uuid);
});

export const thunkUpdatePathPlanParams = appCreateAsyncThunk<{
  uuid: string;
  params: NewtonTraverseParams;
}>("pathPlanner/updateParams", async ({ uuid, params }, { dispatch, getState }) => {
  const plan = findPlan(getState(), uuid);
  if (!plan) return;
  if (
    (plan.params.slopeLimit ?? null) === (params.slopeLimit ?? null) &&
    (plan.params.slopeBufferM ?? null) === (params.slopeBufferM ?? null)
  )
    return;
  dispatch(setPathPlanInputs({ uuid, params }));
  requestPathPlan(dispatch, uuid);
});

/** Retries a failed request now. */
export const thunkRetryPathPlan = appCreateAsyncThunk<{ uuid: string }>(
  "pathPlanner/retry",
  async ({ uuid }, { dispatch, getState }) => {
    const plan = findPlan(getState(), uuid);
    if (!plan) return;
    dispatch(setPathPlanInputs({ uuid }));
    wakePathPlan(uuid);
    await dispatch(thunkRunPathPlanRequest({ uuid }));
  }
);

export const thunkRemovePathPlan = appCreateAsyncThunk<{ uuid: string }>(
  "pathPlanner/remove",
  async ({ uuid }, { dispatch, getState }) => {
    if (getState().map.mapDirective?.uuid === uuid) dispatch(updateMapDirective(null));
    wakePathPlan(uuid);
    runtimes.delete(uuid);
    dispatch(removePathPlan(uuid));
  }
);
