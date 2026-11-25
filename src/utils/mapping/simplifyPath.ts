import { getDistanceBetweenTwoCoordinates } from "utils/mapping/geoMath";

const DEG = Math.PI / 180;

const toUnitVector = ({ lat, lng }: AEGISPoint): Vec3 => {
  const cosLat = Math.cos(lat * DEG);
  return [cosLat * Math.cos(lng * DEG), cosLat * Math.sin(lng * DEG), Math.sin(lat * DEG)];
};

const dot = (u: Vec3, v: Vec3): number => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

const cross = (u: Vec3, v: Vec3): Vec3 => [
  u[1] * v[2] - u[2] * v[1],
  u[2] * v[0] - u[0] * v[2],
  u[0] * v[1] - u[1] * v[0],
];

const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);

/** Angle between unit vectors, accurate for tiny angles. */
const angleBetween = (u: Vec3, v: Vec3): number => Math.atan2(norm(cross(u, v)), dot(u, v));

/**
 * Douglas–Peucker on the sphere: a vertex's distance is its cross-track distance (metres) to
 * the great circle through the span's ends, so it is exact at any latitude, including the
 * poles. The first and last vertices are always kept.
 */
export function simplifyPath(
  path: readonly AEGISPoint[],
  toleranceM: number,
  radius: number
): AEGISPoint[] {
  if (path.length <= 2) return path.map((p) => ({ lat: p.lat, lng: p.lng }));
  const points = path.map(toUnitVector);
  const toleranceRad = toleranceM / radius;

  const keep = new Uint8Array(path.length);
  keep[0] = 1;
  keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const pole = cross(points[a], points[b]);
    const poleLength = norm(pole);
    // Coincident ends (a loop): measure the distance from the start instead.
    const isLoop = poleLength < 1e-15;
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = a + 1; i < b; i++) {
      const d = isLoop
        ? angleBetween(points[i], points[a])
        : Math.abs(Math.asin(Math.min(1, Math.max(-1, dot(points[i], pole) / poleLength))));
      if (d > maxDist) {
        maxDist = d;
        maxIndex = i;
      }
    }
    if (maxDist > toleranceRad) {
      keep[maxIndex] = 1;
      stack.push([a, maxIndex], [maxIndex, b]);
    }
  }
  return path.filter((_, i) => keep[i]).map((p) => ({ lat: p.lat, lng: p.lng }));
}

/** Simplifies, then replaces the ends with `start` and `end` (e.g. the exact stations). */
export function simplifyPathToEndpoints(
  path: readonly AEGISPoint[],
  toleranceM: number,
  radius: number,
  start: AEGISPoint,
  end: AEGISPoint
): AEGISPoint[] {
  if (path.length < 2) return [start, end].map((p) => ({ lat: p.lat, lng: p.lng }));
  const simplified = simplifyPath(path, toleranceM, radius);
  simplified[0] = { lat: start.lat, lng: start.lng };
  simplified[simplified.length - 1] = { lat: end.lat, lng: end.lng };
  return simplified;
}

/** Great-circle length of each segment. */
export function pathSegmentDistances(path: readonly AEGISPoint[], radius: number): number[] {
  const distances: number[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    distances.push(getDistanceBetweenTwoCoordinates(path[i], path[i + 1], radius) ?? 0);
  }
  return distances;
}
