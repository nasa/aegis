/** Times are in minutes. Missing inputs invalidate only the estimates that use them. */
type EvaRoutePlan = {
  uuid: string;
  name: string;
  allotted: number | null;
  movement: number | null;
  dwell: number | null;
  unassigned: number;
  scheduled: number | null;
  distance: number | null;
  legs: {
    name: string;
    distance: number | null;
    minutes: number | null;
    elevation: TotalAscentDescentObj | null;
  }[];
  returns: {
    name: string;
    movement: number | null;
    dwell: number | null;
    walkback: number | null;
  }[];
};

type EvaRouteScenario = {
  time: number | null;
  margin: number | null;
  breakEvenPercent: number | null;
  legs: EvaRoutePlan["legs"];
  returns: {
    name: string;
    walkback: number | null;
    arrival: number | null;
    margin: number | null;
  }[];
};
