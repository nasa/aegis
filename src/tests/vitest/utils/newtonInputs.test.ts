import { canonicalNewtonRequest, newtonPlanet, roundNewtonCoord } from "utils/newtonInputs";

describe("roundNewtonCoord", () => {
  it("rounds to 1e-7 degrees", () => {
    expect(roundNewtonCoord(33.529543847174324)).toBe(33.5295438);
    expect(roundNewtonCoord(-84.22158866054008)).toBe(-84.2215887);
  });
});

describe("newtonPlanet", () => {
  it.each<[Planet | null | undefined, Newton.Planet | null]>([
    ["moon", "moon"],
    [null, "moon"],
    [undefined, "moon"],
    ["earth", "earth"],
    ["mars", null],
  ])("%s → %s", (planet, expected) => {
    expect(newtonPlanet(planet)).toBe(expected);
  });
});

describe("canonicalNewtonRequest", () => {
  const waypoints: Newton.LonLat[] = [
    [33.5021945, -84.223397],
    [33.5295438, -84.2215887],
  ];

  it("has a fixed key order and leaves out omitted parameters", () => {
    expect(
      canonicalNewtonRequest({
        slope_limit: 10,
        waypoints,
        method: "astar",
        planet: "moon",
      })
    ).toBe(JSON.stringify({ planet: "moon", method: "astar", waypoints, slope_limit: 10 }));
  });

  it("differs by planet, order and parameters", () => {
    const base: Newton.TraverseProblem = { planet: "moon", method: "astar", waypoints };
    const signatures = new Set([
      canonicalNewtonRequest(base),
      canonicalNewtonRequest({ ...base, planet: "earth" }),
      canonicalNewtonRequest({ ...base, waypoints: [...waypoints].reverse() }),
      canonicalNewtonRequest({ ...base, slope_limit: 10 }),
      canonicalNewtonRequest({ ...base, slope_buffer_m: 2 }),
    ]);
    expect(signatures.size).toBe(5);
  });
});
