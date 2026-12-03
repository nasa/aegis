import { describe, expect, it } from "vitest";
import Feature from "ol/Feature";
import type { Point } from "ol/geom";
import { LineString } from "ol/geom";

import { pathPlanPinStyles } from "components/interface/map/utils/styles/pathPlanner";
import { pathPlanPointName } from "utils/pathPlanner";

const coords = [
  [0, 0],
  [10, 0],
  [20, 0],
  [30, 0],
];
const feature = new Feature(new LineString(coords));

describe("pathPlanPinStyles", () => {
  it("labels each point as the panel names it: S, then midpoints 1, 2…, then G", () => {
    const styles = pathPlanPinStyles("#ff8c42", coords.length, "");
    expect(styles.map((style) => style.getText()?.getText())).toEqual(["S", "1", "2", "G"]);
    const names = coords.map((_, index) => pathPlanPointName(index, coords.length));
    expect(names).toEqual(["Start", "Midpoint 1", "Midpoint 2", "Goal"]);
  });

  it("puts each midpoint's number on its own vertex", () => {
    const [, first, second] = pathPlanPinStyles("#ff8c42", coords.length, "");
    const at = (style: typeof first) =>
      (style.getGeometryFunction()(feature) as Point).getCoordinates();
    expect(at(first)).toEqual(coords[1]);
    expect(at(second)).toEqual(coords[2]);
  });
});
