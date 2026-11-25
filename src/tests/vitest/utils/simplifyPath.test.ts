import {
  pathSegmentDistances,
  simplifyPath,
  simplifyPathToEndpoints,
} from "utils/mapping/simplifyPath";

const MOON = 1_737_400;
/** Metres per degree of latitude on the Moon. */
const M_PER_DEG = (Math.PI / 180) * MOON;
const ORIGIN: AEGISPoint = { lat: 0, lng: 0 };
/** A point `east` and `north` metres from the origin (at the equator). */
const at = (east: number, north: number): AEGISPoint => ({
  lat: north / M_PER_DEG,
  lng: east / M_PER_DEG,
});

describe("simplifyPath", () => {
  it("drops collinear and within-tolerance vertices, keeping the ends", () => {
    const path = [ORIGIN, at(10, 0.2), at(20, -0.3), at(30, 0.1), at(40, 0)];
    expect(simplifyPath(path, 0.5, MOON)).toEqual([path[0], path[4]]);
  });

  it("keeps a corner beyond the tolerance", () => {
    const path = [ORIGIN, at(10, 0), at(20, 10), at(10, 20), at(0, 20)];
    const simplified = simplifyPath(path, 0.5, MOON);
    expect(simplified).toEqual([path[0], path[1], path[2], path[3], path[4]]);
    expect(simplifyPath(path, 100, MOON)).toEqual([path[0], path[4]]);
  });

  it("handles a loop whose ends coincide", () => {
    const path = [ORIGIN, at(10, 0), at(10, 10), ORIGIN];
    expect(simplifyPath(path, 0.5, MOON).length).toBeGreaterThan(2);
  });

  it("copies short paths and never mutates its input", () => {
    const path = [ORIGIN, at(1, 0)];
    const copy = simplifyPath(path, 0.5, MOON);
    expect(copy).toEqual(path);
    expect(copy[0]).not.toBe(path[0]);
  });
});

describe("simplifyPath near the south pole", () => {
  const DEG = Math.PI / 180;
  /** Inverse south polar stereographic, `x`/`y` in metres from the pole. */
  const fromPolar = (x: number, y: number): AEGISPoint => ({
    lat: -90 + (2 * Math.atan(Math.hypot(x, y) / (2 * MOON))) / DEG,
    lng: Math.atan2(x, y) / DEG,
  });
  /** `n + 1` evenly spaced points on the straight line from `[x0, y0]` to `[x1, y1]`. */
  const polarLine = (x0: number, y0: number, x1: number, y1: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);

  it("reduces a straight line passing near the pole to its ends", () => {
    const path = polarLine(-2000, 300, 2000, 300, 4000).map(([x, y]) => fromPolar(x, y));
    expect(simplifyPath(path, 0.5, MOON)).toEqual([path[0], path[4000]]);
  });

  it("keeps a detour on a path heading away from the pole", () => {
    const path = polarLine(0, 200, 0, 4200, 4000).map(([x, y], i) =>
      fromPolar(i === 2000 ? 4 : x, y)
    );
    expect(simplifyPath(path, 0.5, MOON)).toContainEqual(path[2000]);
  });

  it("measures the tolerance in metres at any latitude", () => {
    const line = polarLine(0, 1000, 1000, 1000, 1000);
    const withBump = (offset: number) =>
      line.map(([x, y], i) => fromPolar(x, i === 500 ? y + offset : y));
    expect(simplifyPath(withBump(0.4), 0.5, MOON)).toHaveLength(2);
    const bumped = withBump(0.6);
    expect(simplifyPath(bumped, 0.5, MOON)).toContainEqual(bumped[500]);
  });
});

describe("simplifyPathToEndpoints", () => {
  it("snaps the ends to the given points", () => {
    const start = at(0.01, 0.01);
    const end = at(40.01, 0);
    expect(simplifyPathToEndpoints([ORIGIN, at(20, 0), at(40, 0)], 0.5, MOON, start, end)).toEqual([
      start,
      end,
    ]);
  });

  it("falls back to the two ends for a degenerate path", () => {
    expect(simplifyPathToEndpoints([ORIGIN], 0.5, MOON, ORIGIN, at(5, 0))).toEqual([
      ORIGIN,
      at(5, 0),
    ]);
  });
});

describe("pathSegmentDistances", () => {
  it("measures each segment", () => {
    const distances = pathSegmentDistances([ORIGIN, at(30, 0), at(30, 40)], MOON);
    expect(distances[0]).toBeCloseTo(30, 3);
    expect(distances[1]).toBeCloseTo(40, 3);
    expect(pathSegmentDistances([ORIGIN], MOON)).toEqual([]);
  });
});
