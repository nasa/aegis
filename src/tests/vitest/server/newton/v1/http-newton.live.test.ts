/**
 * Opt-in smoke test against a real Newton server. Skipped unless NEWTON_LIVE=1:
 *
 *   NEWTON_LIVE=1 NEWTON_BASE_URL=https://jsxim-gisproc1.ndc.nasa.gov/api/v1 \
 *     npx vitest run --config src/tests/vitest/vitest.config.mts \
 *     src/tests/vitest/server/newton/v1/http-newton.live.test.ts
 *
 * The traverse is mission 50's "Geology Tools Demo" → "Auxiliary EVA Sys Demo", which
 * Newton has already planned, so the POST is a cache hit and starts no job.
 */
import {
  newtonGetTraverse,
  newtonHealth,
  newtonOptionsFromEnv,
  newtonPostTraverse,
  newtonProbePoint,
} from "server/newton/v1/http-newton";
import { buildTraverseProblem } from "server/newton/v1/convert";
import { toNewtonTraverseResult } from "server/newton/traverses";

const live = process.env.NEWTON_LIVE === "1";
const START: AEGISPoint = { lat: -84.223397, lng: 33.5021945 };
const GOAL: AEGISPoint = { lat: -84.2215887, lng: 33.5295438 };

describe.skipIf(!live)("Newton live smoke test", () => {
  const options = newtonOptionsFromEnv();

  it("has a base URL", () => {
    expect(options.baseUrl).toBeTruthy();
  });

  it("reports health", async () => {
    const result = await newtonHealth(options);
    expect(result).toMatchObject({ kind: "ok", data: { status: "ok" } });
  });

  it("probes a point inside ms3", async () => {
    const result = await newtonProbePoint(
      { planet: "moon", lon: START.lng ?? 0, lat: START.lat ?? 0 },
      options
    );
    expect(result.kind === "ok" && result.data.maps.some((m) => m.type === "slope")).toBe(true);
  });

  it("returns a cached traverse without starting a job", async () => {
    const built = buildTraverseProblem({ planet: "moon", waypoints: [START, GOAL] });
    if (built.kind === "invalid") throw new Error(built.message);
    const posted = await newtonPostTraverse(built.problem, options);
    expect(posted).toMatchObject({ kind: "ok", data: { reuse: "cached" } });
    if (posted.kind !== "ok") return;
    expect(posted.data.requestHash).toMatch(/^v1:[0-9a-f]{64}$/);

    const traverse = await newtonGetTraverse(posted.data.traverseId, options);
    expect(traverse.kind === "ok" && traverse.data.status).toBe("succeeded");
    if (traverse.kind === "ok") {
      expect(traverse.data.path?.coordinates.length).toBeGreaterThan(2);
      expect(traverse.data.request_hash).toBe(posted.data.requestHash);
      const result = toNewtonTraverseResult(posted.data.traverseId, traverse.data);
      expect(result).toMatchObject({ status: "succeeded", error: null });
      expect(result.waypoints).toHaveLength(2);
      expect(result.path[0]).toEqual(result.waypoints[0]);
      expect(result.path.length).toBeLessThan(traverse.data.path.coordinates.length);
    }
  });
});
