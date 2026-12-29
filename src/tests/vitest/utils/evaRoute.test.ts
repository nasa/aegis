import { generateBlankMission } from "store/storeUtils/mission";
import { generateBlankStation } from "store/storeUtils/station";
import { generateBlankTraverse } from "store/storeUtils/traverse";
import { generateBlankEVA } from "store/storeUtils/eva";
import { generateBlankAction } from "store/storeUtils/action";
import { buildRoutePlan, projectRoute } from "utils/evaRoute";
import { profileInputSignature } from "utils/terrainProfileInputs";
import { TERRAIN_PROFILE_NO_DATA_ELEVATION_METERS } from "utils/elevation";

function fixture() {
  const home = { lat: 0, lng: 0 };
  const site = { lat: 0, lng: 0.01 };
  const mission = generateBlankMission({
    landerLocation: home,
    traverseRate: 3,
    walkbackRate: 2,
    demFilePath: "example.tif",
  });
  mission.stations.start = generateBlankStation({
    uuid: "start",
    isLanderXgress: true,
    location: home,
  });
  mission.stations.site = generateBlankStation({
    uuid: "site",
    location: site,
    walkbackPath: [site, home],
    walkbackPathSegmentDistances: [300],
  });
  mission.stations.end = generateBlankStation({
    uuid: "end",
    isLanderXgress: true,
    location: home,
  });
  const leg = generateBlankTraverse({
    uuid: "out",
    path: [home, site],
    pathSegmentDistances: [300],
    traverseRate: 1.5,
  });
  mission.traverses.out = leg;
  mission.traverses.back = generateBlankTraverse({
    uuid: "back",
    path: [site, home],
    pathSegmentDistances: [300],
  });
  const eva = generateBlankEVA({
    duration: 40,
    traverseRate: 6,
    sequence: [
      { type: "station", uuid: "start" },
      { type: "traverse", uuid: "out" },
      { type: "station", uuid: "site" },
      { type: "traverse", uuid: "back" },
      { type: "station", uuid: "end" },
    ],
  });
  mission.actions = {
    first: generateBlankAction({ stationUuid: "site", crewAssigned: ["EV1"], duration: 7 }),
    second: generateBlankAction({ stationUuid: "site", crewAssigned: ["EV2"], duration: 5 }),
    sample: generateBlankAction({ traverseUuid: "out", crewAssigned: ["EV1", "EV2"], duration: 3 }),
    later: generateBlankAction({ stationUuid: "end", crewAssigned: ["EV2"], duration: 2 }),
    unassigned: generateBlankAction({ stationUuid: "start", duration: 8 }),
    disabled: generateBlankAction({
      traverseUuid: "out",
      crewAssigned: ["EV1"],
      enabled: false,
      duration: 20,
    }),
  };
  const profiles: TerrainProfiles = {
    out: {
      inputSignature: profileInputSignature(mission, leg.path, leg.pathSegmentDistances),
      path: leg.path,
      distances: leg.pathSegmentDistances,
      status: "ready",
      error: null,
      profile: { elevationsMeters: [[100, 109, 105]], terrainSlopesDegrees: [[null, null, null]] },
    },
  };
  return { mission, leg, eva, profiles, read: () => buildRoutePlan(mission, eva, profiles) };
}

test("scales travel only and replaces the remaining sequence with the station walkback", () => {
  const { read, mission } = fixture();
  // 12 + 3 min movement, dwell 3 + max(7, 5) + 2. Only the first leg precedes the walkback.
  const plan = read();
  expect(plan).toMatchObject({
    movement: expect.closeTo(15, 10),
    dwell: 12,
    unassigned: 8,
    distance: 600,
    scheduled: 63,
  });
  expect(projectRoute(plan, 100, 0)).toMatchObject({
    time: 27,
    margin: 13,
    returns: [{ walkback: 9, arrival: 31, margin: 9 }],
  });
  expect(projectRoute(plan, 50, 3)).toMatchObject({
    time: 42,
    margin: -5,
    breakEvenPercent: expect.closeTo(60, 10),
    returns: [{ walkback: 18, arrival: 52, margin: -15 }],
  });
  mission.stations.site.walkbackTraverseRate = 3;
  expect(projectRoute(read(), 100, 0).returns[0].walkback).toBeCloseTo(6, 10);
});

test("the original timeline honors zero overrides and rounds each item independently", () => {
  const { read, mission, leg } = fixture();
  mission.stations.start.duration = 0;
  mission.stations.end.duration = 0;
  mission.stations.site.duration = 1.2;
  leg.duration = 1.3;
  expect(read().scheduled).toBe(7); // 2 + 2 + 3
  expect(projectRoute(read(), 100, 0).time).toBe(27);
});

test("only current, complete elevation samples count, independent of slope and movement", () => {
  const { read, profiles, mission } = fixture();
  expect(read().legs[0].elevation).toEqual({ totalMetersClimbed: 9, totalMetersDescended: 4 });
  const entry = profiles.out;
  entry.profile.elevationsMeters = [[100, TERRAIN_PROFILE_NO_DATA_ELEVATION_METERS, 105]];
  expect(read().legs[0].elevation).toBeNull();
  entry.profile.elevationsMeters = [[100, 105]];
  entry.status = "idle";
  expect(read().legs[0].elevation).toBeNull();
  entry.status = "ready";
  mission.demResolution = 25;
  expect(read().legs[0].elevation).toBeNull();
  expect(read().movement).toBeCloseTo(15, 10);
});

test("a missing return path or allotment leaves independent estimates intact", () => {
  const { mission, eva, read } = fixture();
  mission.stations.site.walkbackPath.reverse();
  expect(projectRoute(read(), 100, 0)).toMatchObject({
    time: 27,
    returns: [{ walkback: null, arrival: null, margin: null }],
  });
  eva.duration = null;
  expect(projectRoute(read(), 100, 0)).toMatchObject({
    time: 27,
    margin: null,
    breakEvenPercent: null,
  });
  eva.duration = 12;
  expect(projectRoute(read(), 100, 0)).toMatchObject({ margin: -15, breakEvenPercent: null });
});

test("a gap invalidates dependent times without erasing an earlier return estimate", () => {
  const { mission, read, leg } = fixture();
  mission.traverses.back.pathSegmentDistances = null;
  expect(projectRoute(read(), 100, 0)).toMatchObject({
    time: null,
    margin: null,
    returns: [{ arrival: 31 }],
  });
  leg.traverseRate = 0;
  expect(projectRoute(read(), 100, 0).returns[0]).toMatchObject({ walkback: 9, arrival: null });
  delete mission.stations.site;
  expect(projectRoute(read(), 100, 0).time).toBeNull();
});
