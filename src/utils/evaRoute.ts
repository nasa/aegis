import { getTraverseNeighborUuids } from "operations/helpers/evaSequence";
import { getCalcFieldsForActions } from "store/processing/calculatedFields";
import { isKnownElevation } from "utils/elevation";
import { calcPathDurationMins, calculateAscentAndDescent } from "utils/mapping/geoMath";
import { profileInputSignature } from "utils/terrainProfileInputs";

const valid = (value: number | null): boolean => Number.isFinite(value) && value >= 0;

const add = (a: number | null, b: number | null): number | null =>
  valid(a) && valid(b) && Number.isFinite(a + b) ? a + b : null;

const samePoint = (a: AEGISPoint, b: AEGISPoint): boolean =>
  !!a && !!b && a.lat === b.lat && a.lng === b.lng;

/** Missing geometry or an unset rate must not become a zero-minute journey. */
function travel(
  path: AEGISPoint[],
  distances: number[],
  start: AEGISPoint,
  end: AEGISPoint,
  rate: number
) {
  if (
    !distances?.length ||
    path?.length !== distances.length + 1 ||
    !samePoint(path[0], start) ||
    !samePoint(path.at(-1), end) ||
    !path.every((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)) ||
    distances.some((d, i) => !valid(d) || (d === 0 && !samePoint(path[i], path[i + 1])))
  ) {
    return { distance: null, minutes: null };
  }
  const distance = distances.reduce((a, b) => a + b, 0);
  const minutes = rate > 0 && Number.isFinite(rate) ? calcPathDurationMins(distances, rate) : null;
  return { distance: valid(distance) ? distance : null, minutes: valid(minutes) ? minutes : null };
}

/** Use only complete samples for the committed path and current DEM. */
function elevation(mission: Mission, leg: Traverse, entry: TerrainProfileEntry) {
  const samples = entry?.profile?.elevationsMeters;
  if (
    entry?.status !== "ready" ||
    samples?.length !== leg.pathSegmentDistances.length ||
    entry.inputSignature !== profileInputSignature(mission, leg.path, leg.pathSegmentDistances) ||
    !samples.every((row) => row.length >= 2 && row.every(isKnownElevation))
  )
    return null;
  return calculateAscentAndDescent(samples);
}

/** Capture cumulative work at each station before substituting its walkback for the remaining legs. */
export function buildRoutePlan(
  mission: Mission,
  eva: Eva,
  profiles: TerrainProfiles
): EvaRoutePlan {
  const actions = Object.values(mission.actions).filter((a) => a.enabled);
  const plan: EvaRoutePlan = {
    uuid: eva.uuid,
    name: eva.name,
    allotted: valid(eva.duration) ? eva.duration : null,
    movement: 0,
    dwell: 0,
    distance: 0,
    unassigned: 0,
    scheduled: eva.sequence.length ? 0 : null,
    legs: [],
    returns: [],
  };
  let previousType: EvaSequenceItem["type"] | undefined;
  for (const { type, uuid } of eva.sequence) {
    if (previousType === type) {
      // An unfinished sequence may have two stations with no connecting leg.
      plan.distance = null;
      plan.movement = null;
      plan.scheduled = null;
    }
    previousType = type;
    const item = type === "station" ? mission.stations[uuid] : mission.traverses[uuid];
    const work = actions.filter(
      (a) => (type === "station" ? a.stationUuid : a.traverseUuid) === uuid
    );
    const { totalDwellTime, totalUnassignedTime } = getCalcFieldsForActions(work);
    const dwell = item && work.every((a) => valid(a.duration)) ? totalDwellTime : null;
    plan.dwell = add(plan.dwell, dwell);
    plan.unassigned += totalUnassignedTime;
    let calculated = dwell;

    if (type === "traverse") {
      const leg = mission.traverses[uuid];
      const { beforeUuid, afterUuid } = getTraverseNeighborUuids(eva.sequence, uuid);
      const { distance, minutes } = travel(
        leg?.path,
        leg?.pathSegmentDistances,
        mission.stations[beforeUuid]?.location,
        mission.stations[afterUuid]?.location,
        leg?.traverseRate ?? eva.traverseRate ?? mission.traverseRate
      );
      calculated = add(dwell, minutes);
      plan.movement = add(plan.movement, minutes);
      plan.distance = add(plan.distance, distance);
      plan.legs.push({
        name: leg?.name || "Unnamed traverse",
        distance,
        minutes,
        elevation: distance == null ? null : elevation(mission, leg, profiles[uuid]),
      });
    } else if (!mission.stations[uuid]?.isLanderXgress) {
      const station = mission.stations[uuid];
      const { minutes } = travel(
        station?.walkbackPath,
        station?.walkbackPathSegmentDistances,
        station?.location,
        mission.landerLocation,
        station?.walkbackTraverseRate ?? mission.walkbackRate
      );
      plan.returns.push({
        name: station?.name || "Unnamed station",
        movement: plan.movement,
        dwell: plan.dwell,
        walkback: minutes,
      });
    }
    // The original timeline rounds each resolved duration before summing.
    const duration = item?.duration ?? calculated;
    plan.scheduled = add(plan.scheduled, valid(duration) ? Math.ceil(duration) : null);
  }
  if (!plan.legs.length) {
    plan.movement = null;
    plan.distance = null;
  }
  return plan;
}

/** Only movement scales with speed. The reserve is withheld from both time budgets. */
export function projectRoute(
  plan: EvaRoutePlan,
  speedPercent: number,
  reserve: number
): EvaRouteScenario {
  const scale = (minutes: number | null) =>
    valid(minutes) && speedPercent > 0 && Number.isFinite(speedPercent)
      ? minutes / (speedPercent / 100)
      : null;
  const margin = (minutes: number | null) =>
    plan.allotted != null && valid(minutes) && valid(reserve)
      ? plan.allotted - minutes - reserve
      : null;
  const travelBudget = margin(plan.dwell);
  const time = add(scale(plan.movement), plan.dwell);
  return {
    time,
    margin: margin(time),
    breakEvenPercent:
      travelBudget > 0 && plan.movement > 0 ? (100 * plan.movement) / travelBudget : null,
    legs: plan.legs.map((leg) => ({ ...leg, minutes: scale(leg.minutes) })),
    returns: plan.returns.map((station) => {
      const arrival = add(scale(add(station.movement, station.walkback)), station.dwell);
      return {
        name: station.name,
        walkback: scale(station.walkback),
        arrival,
        margin: margin(arrival),
      };
    }),
  };
}
