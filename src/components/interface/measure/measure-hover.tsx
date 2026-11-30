import type { FunctionComponent } from "react";

import timelineStyles from "../timeline/timeline.module.css";
import measureStyles from "./measure.module.css";
import { hmmssFromSeconds } from "utils/formatting";

const MeasureHoverValues: FunctionComponent<{
  hoverValues: MeasureHoverValues;
}> = ({ hoverValues }) => {
  const showsTime = hoverValues.totalDurationSeconds !== null;
  // Tighter rows keep the extra time rows and the slope key inside the fixed panel height
  const itemClassName = `${timelineStyles.timelineHoverValueItem} ${showsTime ? measureStyles.measureHoverValueItemCompact : ""}`;
  return (
    <div className={measureStyles.measureHoverContainer}>
      <div className={timelineStyles.timelineHoverValues}>
        <div className={itemClassName}>
          <div className={timelineStyles.timelineHoverValueTitle}>Tot Distance (m)</div>
          <div className={timelineStyles.timelineHoverValue}>
            {hoverValues.totalDistanceMeters?.toFixed(0)}
          </div>
        </div>
        <div className={itemClassName}>
          <div className={timelineStyles.timelineHoverValueTitle}>Distance (m)</div>
          <div className={timelineStyles.timelineHoverValue}>
            {hoverValues.distanceFromStartMeters?.toFixed(0)}
          </div>
        </div>
        {showsTime && (
          <>
            <div className={itemClassName}>
              <div className={timelineStyles.timelineHoverValueTitle}>Tot Time</div>
              <div className={timelineStyles.timelineHoverValue}>
                {hmmssFromSeconds(hoverValues.totalDurationSeconds)}
              </div>
            </div>
            <div className={itemClassName}>
              <div className={timelineStyles.timelineHoverValueTitle}>Time</div>
              <div className={timelineStyles.timelineHoverValue}>
                {hoverValues.durationFromStartSeconds === null
                  ? null
                  : hmmssFromSeconds(hoverValues.durationFromStartSeconds)}
              </div>
            </div>
          </>
        )}
        <div className={itemClassName}>
          <div className={timelineStyles.timelineHoverValueTitle}>Rel Elev (m)</div>
          <div className={timelineStyles.timelineHoverValue}>
            {hoverValues.elevationMeters?.toFixed(0)}
          </div>
        </div>
        <div className={itemClassName}>
          <div className={timelineStyles.timelineHoverValueTitle}>Path Grade (°)</div>
          <div className={timelineStyles.timelineHoverValue}>
            {hoverValues.pathGradeDegrees?.toFixed(1) ?? "—"}
          </div>
        </div>
        <div className={itemClassName}>
          <div className={timelineStyles.timelineHoverValueTitle}>Terrain Slope (°)</div>
          <div className={timelineStyles.timelineHoverValue}>
            {hoverValues.terrainSlopeDegrees?.toFixed(1) ?? "—"}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MeasureHoverValues;
