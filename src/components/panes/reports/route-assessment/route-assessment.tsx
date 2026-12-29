import { useMemo, useState, type FunctionComponent } from "react";
import { getAsPlannedEvas } from "utils/evaReportColumns";
import { buildRoutePlan, projectRoute } from "utils/evaRoute";
import { refEqual, useAppSelector } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import shared from "../shared/report-grid.module.css";
import styles from "./route-assessment.module.css";

const format = (value: number | null, unit = " min") =>
  Number.isFinite(value) ? Number(value.toFixed(2)) + unit : "—";

const Route: FunctionComponent<{ plan: EvaRoutePlan; speed: number; reserve: number }> = ({
  plan,
  speed,
  reserve,
}) => {
  const scenario = projectRoute(plan, speed, reserve);
  const covered = plan.legs.filter((leg) => leg.elevation).length;
  const name = plan.name || "Unnamed EVA";
  return (
    <article aria-label={name} className={styles.route}>
      <h3>{name}</h3>
      <dl>
        <div>
          <dt>Route time</dt>
          <dd>{format(scenario.time)}</dd>
        </div>
        <div>
          <dt>Allotted</dt>
          <dd>{format(plan.allotted)}</dd>
        </div>
        <div>
          <dt>Margin after reserve</dt>
          <dd className={scenario.margin < 0 ? styles.warning : undefined}>
            {format(scenario.margin)}
          </dd>
        </div>
        <div>
          <dt>Break-even speed</dt>
          <dd>{format(scenario.breakEvenPercent, "%")}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>{format(plan.distance, " m")}</dd>
        </div>
        <div>
          <dt>Elevation coverage</dt>
          <dd>
            {covered} / {plan.legs.length} legs
          </dd>
        </div>
      </dl>
      {scenario.time == null && (
        <p className={styles.warning}>Check the sequence, paths, action durations and rates.</p>
      )}
      <p>Original schedule including duration overrides and rounding: {format(plan.scheduled)}.</p>
      {plan.unassigned > 0 && (
        <p className={styles.warning}>
          Unassigned work excluded from dwell: {format(plan.unassigned)}.
        </p>
      )}
      {scenario.returns.some((row) => row.walkback == null) && (
        <p className={styles.warning}>Some station walkbacks lack a valid path or rate.</p>
      )}
      {plan.legs.length > 0 && (
        <details>
          <summary>Route details</summary>
          <table>
            <thead>
              <tr>
                <th>Traverse</th>
                <th>Distance</th>
                <th>Travel</th>
                <th>Ascent</th>
                <th>Descent</th>
              </tr>
            </thead>
            <tbody>
              {scenario.legs.map((leg, i) => (
                <tr key={i}>
                  <th scope="row">{leg.name}</th>
                  <td>{format(leg.distance, " m")}</td>
                  <td>{format(leg.minutes)}</td>
                  <td>{format(leg.elevation?.totalMetersClimbed, " m")}</td>
                  <td>{format(leg.elevation?.totalMetersDescended, " m")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {scenario.returns.length > 0 && (
            <>
              <table>
                <thead>
                  <tr>
                    <th>After station</th>
                    <th>Walkback</th>
                    <th>Arrival</th>
                    <th>Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {scenario.returns.map((row, i) => (
                    <tr key={i}>
                      <th scope="row">{row.name}</th>
                      <td>{format(row.walkback)}</td>
                      <td>{format(row.arrival)}</td>
                      <td className={row.margin < 0 ? styles.warning : undefined}>
                        {format(row.margin)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                Arrival counts minutes from EVA start through station work and the walk back to the
                lander. It excludes ingress and later tasks.
              </p>
            </>
          )}
        </details>
      )}
    </article>
  );
};

/** Local scenarios use committed plans. Changing a slider never edits the mission. */
const RouteAssessment: FunctionComponent = () => {
  const mission = useMissionDocSelector((m) => m, refEqual);
  const profiles = useAppSelector((state) => state.terrainProfiles.profiles, refEqual);
  const [speed, setSpeed] = useState(100);
  const [reserve, setReserve] = useState(0);
  const plans = useMemo(
    () =>
      mission ? getAsPlannedEvas(mission).map((eva) => buildRoutePlan(mission, eva, profiles)) : [],
    [mission, profiles]
  );
  if (!plans.length) return <div>No planned EVAs.</div>;
  return (
    <div className={styles.body}>
      <div className={shared.controls}>
        <label className={shared.controlGroup}>
          Travel speed
          <input
            type="range"
            aria-label="Travel speed"
            min={50}
            max={100}
            step={5}
            value={speed}
            onChange={(e) => setSpeed(e.target.valueAsNumber)}
          />
          {speed}%
        </label>
        <label className={shared.controlGroup}>
          Reserve
          <input
            type="range"
            aria-label="Reserve minutes"
            min={0}
            max={60}
            value={reserve}
            onChange={(e) => setReserve(e.target.valueAsNumber)}
          />
          {reserve} min
        </label>
        <button
          type="button"
          className={shared.columnVisibilityPanelButton}
          onClick={() => {
            setSpeed(100);
            setReserve(0);
          }}
        >
          Reset scenario
        </button>
      </div>
      <p>
        Speed scales travel and walkbacks. Margins use calculated time and the selected reserve.
        Manual durations apply only to the original schedule.
      </p>
      <details>
        <summary>Calculation assumptions</summary>
        <p>
          Route time uses EVA Comparison movement and the longer crew dwell at each item. Break-even
          speed is the percentage of planned speed needed to finish within the allotment after dwell
          and reserve. A value above 100% exceeds planned speed.
        </p>
        <p>
          Only complete elevation profiles for the current path count toward coverage. A dash means
          unavailable. These timing scenarios do not model terrain effects on speed, life support or
          route safety.
        </p>
      </details>
      <div className={styles.plans}>
        {plans.map((plan) => (
          <Route key={plan.uuid} plan={plan} speed={speed} reserve={reserve} />
        ))}
      </div>
    </div>
  );
};
export default RouteAssessment;
