import type { FunctionComponent, ReactNode } from "react";
import { useEffect, useState } from "react";

import measureStyles from "../measure/measure.module.css";
import styles from "./pathPlanner.module.css";
import PathPlannerTabs from "./path-planner-tabs";
import { Button, PathColorPickerMenu } from "../form/globalFields";
import { useAppDispatch } from "utils/useAppDispatch";
import { deepEqual, refEqual, useAppSelector } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import { updateMapDirective } from "store/map";
import { setPathPlanColor } from "store/pathPlanner";
import { thunkUpdateMapDirective } from "store/thunk/thunkMap";
import {
  NEWTON_DEFAULT_SLOPE_LIMIT,
  thunkFlushPathPlan,
  thunkRetryPathPlan,
  thunkUpdatePathPlanParams,
} from "store/thunk/thunkPathPlanner";
import { formatLatLng } from "utils/coordinateEntry";
import {
  formatLgrsFromLatLon,
  GRID_LABEL_SCHEME_NAMES,
  LGRS_DISPLAY_PRECISION_METERS,
} from "utils/lgrs/display";
import { useMissionCoordinateSystem } from "components/interface/map/hooks/useMissionGridSystem";
import { useResolvedMissionGrid } from "components/interface/map/hooks/useResolvedMissionGrid";
import { isPathPlanResultCurrent, pathLengthMeters, pathPlanPointName } from "utils/pathPlanner";

const NEWTON_DOWN_MESSAGE =
  "Newton is not responding. The Path Planner comes back on its own once Newton answers.";

/** Is the plan waiting on AEGIS or Newton (shows a spinner)? */
export const isPathPlanBusy = (plan: PathPlan): boolean =>
  !plan.request.error && plan.request.status === "pending";

/** The panel's status line for a plan. */
export function pathPlanStatusLabel(plan: PathPlan): string {
  const { status, traverseId, result, error } = plan.request;
  if (error) return error.message;
  switch (status) {
    case "idle":
      return plan.pointsTouched
        ? "Move the points apart"
        : "Edit the points on the map to plan a path";
    case "debouncing":
      return "Waiting…";
    case "pending": {
      if (!traverseId) return "Sending to Newton…";
      const job = result?.traverseId === traverseId ? result : null;
      if (job?.status === "in_progress") return "Planning…";
      return "Waiting for Newton…";
    }
    case "ready":
      return "Ready";
    default:
      return "";
  }
}

const formatMeters = (meters: number) => `${Math.round(meters).toLocaleString()} m`;

/** e.g. "+38 m, +12 %" */
export function formatLengthDifference(pathMeters: number, straightMeters: number): string {
  const diff = pathMeters - straightMeters;
  const sign = diff >= 0 ? "+" : "−";
  const percent = straightMeters > 0 ? Math.round((Math.abs(diff) / straightMeters) * 100) : 0;
  return `${sign}${Math.round(Math.abs(diff)).toLocaleString()} m, ${sign}${percent} %`;
}

/** Parses the slope limit field; empty is the default limit, null is invalid. */
export function parseSlopeLimit(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return NEWTON_DEFAULT_SLOPE_LIMIT;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 && value <= 90 ? value : null;
}

const SlopeLimitField: FunctionComponent<{ plan: PathPlan; enabled: boolean }> = ({
  plan,
  enabled,
}) => {
  const dispatch = useAppDispatch();
  const stored = plan.params.slopeLimit ?? NEWTON_DEFAULT_SLOPE_LIMIT;
  const [text, setText] = useState(String(stored));
  useEffect(() => setText(String(stored)), [stored, plan.uuid]);
  const parsed = parseSlopeLimit(text);

  const commit = () => {
    if (parsed === null) return;
    setText(String(parsed));
    dispatch(
      thunkUpdatePathPlanParams({ uuid: plan.uuid, params: { ...plan.params, slopeLimit: parsed } })
    );
  };

  return (
    <label className={styles.slopeLimit}>
      <span>Slope limit (°)</span>
      <input
        className={`${styles.slopeLimitInput} ${parsed === null ? styles.slopeLimitInvalid : ""}`}
        aria-label="Slope limit (degrees)"
        inputMode="decimal"
        value={text}
        disabled={!enabled}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
    </label>
  );
};

/** Lat/lng, and the grid coordinate when the mission has a grid system. */
const PathPlanPoint: FunctionComponent<{
  label: string;
  point: AEGISPoint;
  gridSystem: LgrsGridSystem | null;
  gridStyle: LgrsDisplayStyle;
}> = ({ label, point, gridSystem, gridStyle }) => {
  const testId = `path-plan-point-${label.toLowerCase().replace(/\s+/g, "-")}`;
  const gridName =
    gridSystem?.id === "earth-wgs84" ? GRID_LABEL_SCHEME_NAMES[gridSystem.scheme] : "LGRS";
  const grid = gridSystem
    ? formatLgrsFromLatLon(gridSystem, point, LGRS_DISPLAY_PRECISION_METERS, gridStyle)
    : null;
  return (
    <div className={styles.summaryRow} data-testid={testId}>
      <span className={styles.summaryTitle}>{label}</span>
      <span className={styles.pointValues}>
        <span>{formatLatLng(point)}</span>
        {gridSystem && (
          <span>
            {gridName} {grid ?? "—"}
          </span>
        )}
      </span>
    </div>
  );
};

const SummaryRow: FunctionComponent<{
  title: string;
  testId?: string;
  children: ReactNode;
}> = ({ title, testId, children }) => (
  <div className={styles.summaryRow} data-testid={testId}>
    <span className={styles.summaryTitle}>{title}</span>
    <span>{children}</span>
  </div>
);

/** The plan's points on the left; the shown path's details on the right. */
const PathPlanSummary: FunctionComponent<{ plan: PathPlan }> = ({ plan }) => {
  const planet = useMissionDocSelector((mission) => mission.planet, refEqual);
  const gridSystem = useMissionCoordinateSystem();
  const gridStyle: LgrsDisplayStyle =
    useResolvedMissionGrid().kind === "dynamic-lgrs" ? "full" : "condensed";
  const straightMeters = pathLengthMeters(plan.points, planet);
  // The path on the map: the newest one found, which may be for older points.
  const shown = plan.request.pathResult;
  const current = !!shown && isPathPlanResultCurrent(plan, planet, shown);
  const pathMeters = shown?.segmentDistances
    ? shown.segmentDistances.reduce((sum, meters) => sum + meters, 0)
    : null;
  const pathStraightMeters = shown ? pathLengthMeters(shown.waypoints, planet) : null;
  const older = shown && !current ? " (older path)" : "";

  return (
    <div className={styles.summary} data-testid="path-plan-summary">
      <div className={styles.summaryColumn} data-testid="path-plan-points">
        {plan.points.map((point, index) => (
          <PathPlanPoint
            key={index}
            label={pathPlanPointName(index, plan.points.length)}
            point={point}
            gridSystem={gridSystem}
            gridStyle={gridStyle}
          />
        ))}
      </div>
      <div className={styles.summaryColumn} data-testid="path-plan-details">
        <SummaryRow title="Straight line">{formatMeters(straightMeters)}</SummaryRow>
        <SummaryRow title="A* path" testId="path-plan-length">
          {pathMeters == null ? "—" : `${formatMeters(pathMeters)}${older}`}
        </SummaryRow>
        {pathMeters != null && (
          <SummaryRow title="Difference">
            {formatLengthDifference(pathMeters, pathStraightMeters)}
            {older}
          </SummaryRow>
        )}
        {shown && (
          <SummaryRow title="Path slope limit" testId="path-plan-slope-limit">
            {shown.params?.slopeLimit ?? NEWTON_DEFAULT_SLOPE_LIMIT}°{older}
          </SummaryRow>
        )}
        {shown?.mapInfo?.length ? (
          <SummaryRow title="Slope map">
            {shown.mapInfo.map((info) => info.name).join(", ")}
          </SummaryRow>
        ) : null}
        {shown?.runtimeMs != null && (
          <SummaryRow title="Planning time">{(shown.runtimeMs / 1000).toFixed(1)} s</SummaryRow>
        )}
      </div>
    </div>
  );
};

const PathPlanner: FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const plan = useAppSelector(
    (state) =>
      state.pathPlanner.plans.find((item) => item.uuid === state.pathPlanner.selectedPlanUuid),
    deepEqual
  );
  const editing = useAppSelector(
    (state) =>
      !!plan &&
      state.map.mapDirective?.uuid === plan.uuid &&
      state.map.mapDirective?.mapAction === "editPolyline",
    refEqual
  );

  const newtonDown = useAppSelector(
    (state) => state.pathPlanner.coverage.status === "error",
    refEqual
  );

  const status = plan ? pathPlanStatusLabel(plan) : "";
  const failed = !!plan?.request.error;

  return (
    <div className={measureStyles.measureContainer}>
      <div className={measureStyles.measureBodyContainer}>
        <div className={`${measureStyles.measureBodyLeftContainer} ${styles.leftColumn}`}>
          {plan && (
            <>
              <div className={measureStyles.panelButtonsContainer}>
                <PathColorPickerMenu
                  currentColor={plan.color}
                  editMode={!editing}
                  direction={"right"}
                  updateColor={(color) => dispatch(setPathPlanColor({ uuid: plan.uuid, color }))}
                  styleContainer={{ padding: "0px 5px 0px 5px", width: "75px" }}
                />
                {editing ? (
                  <Button
                    label="Finished"
                    style={{ width: "75px" }}
                    onClick={() => {
                      dispatch(
                        thunkUpdateMapDirective({
                          uuid: plan.uuid,
                          mapItemType: "pathPlan",
                          mapAction: "saveEditPolyline",
                        })
                      );
                      dispatch(thunkFlushPathPlan({ uuid: plan.uuid }));
                    }}
                  />
                ) : (
                  <Button
                    label="Edit Points on Map"
                    style={{ width: "125px" }}
                    enabled={!newtonDown}
                    toolTip={newtonDown ? NEWTON_DOWN_MESSAGE : undefined}
                    onClick={() =>
                      dispatch(
                        updateMapDirective({
                          uuid: plan.uuid,
                          mapItemType: "pathPlan",
                          mapAction: "editPolyline",
                        })
                      )
                    }
                  />
                )}
              </div>
              <SlopeLimitField plan={plan} enabled={!editing && !newtonDown} />
            </>
          )}
        </div>
        <div className={measureStyles.measureBodyRightContainer}>
          <PathPlannerTabs />
          <div className={`${measureStyles.measureCanvasContainer} ${styles.body}`}>
            {newtonDown && (
              <div
                className={styles.newtonDown}
                role="alert"
                data-testid="path-planner-newton-down"
              >
                {NEWTON_DOWN_MESSAGE}
              </div>
            )}
            {plan ? (
              <>
                <div
                  className={`${styles.status} ${failed ? styles.statusError : ""}`}
                  role="status"
                  data-testid="path-plan-status"
                >
                  {isPathPlanBusy(plan) && (
                    <span
                      className={styles.spinner}
                      aria-hidden="true"
                      data-testid="path-plan-spinner"
                    />
                  )}
                  <span>{status}</span>
                  {failed && plan.request.error.retryable && !newtonDown && (
                    <Button
                      label="Retry"
                      size="xs"
                      onClick={() => dispatch(thunkRetryPathPlan({ uuid: plan.uuid }))}
                    />
                  )}
                </div>
                <PathPlanSummary plan={plan} />
              </>
            ) : (
              <div className={styles.empty}>
                Add a plan with + to see Newton&apos;s A* path along 2 or more waypoints.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PathPlanner;
