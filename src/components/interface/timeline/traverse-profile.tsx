import type { FunctionComponent, MutableRefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import paper from "paper";
import throttle from "lodash/throttle";
import isNil from "lodash/isNil";
import measureStyles from "../measure/measure.module.css";
import MeasureHoverValues from "../measure/measure-hover";
import * as MeasureDrawing from "../measure/measure-drawing";
import { initMeasurePaperRefs } from "../measure/measure";
import SlopeLegend from "../slope-legend";
import { Button } from "../form/globalFields";
import { deepEqual, refEqual, useAppSelector } from "utils/useAppSelector";
import { useAppDispatch } from "utils/useAppDispatch";
import { useMissionDocSelector } from "utils/useDocSelector";
import { usesGridCoordinates } from "utils/planets";
import { getSegmentBearing } from "utils/mapping/geoMath";
import { clearMapItemHover } from "store/hover";
import { setTimelineExpandedTraverseUuid } from "store/interface";
import { calcTraverseEffectiveRate } from "store/processing/calculatedFields";
import { getMissionCoordinateSystem } from "utils/lgrs/system";

const initHoverValues: MeasureHoverValues = {
  totalDistanceMeters: null,
  distanceFromStartMeters: null,
  totalDurationSeconds: null,
  durationFromStartSeconds: null,
  elevationMeters: null,
  pathGradeDegrees: null,
  terrainSlopeDegrees: null,
};

/**
 * Shows one traverse of the selected EVA across the whole bottom panel, drawn like the
 * measure tool graph: distance along the x-axis, elevation profile, slope bands, per-segment
 * distance, elevation change and grade, and the traverse time along the top.
 */
const TraverseProfile: FunctionComponent<{ traverseUuid: string }> = ({ traverseUuid }) => {
  const dispatch = useAppDispatch();
  const selectedEvaUuid = useAppSelector((state) => state.eva.selectedEvaUuid, refEqual);
  const terrainProfile = useAppSelector(
    (state) =>
      state.terrainProfiles.previews[traverseUuid] ??
      state.terrainProfiles.profiles[traverseUuid] ??
      null,
    refEqual
  );
  const slopeColorMode = useAppSelector((state) => state.interface.slopeColorMode, refEqual);
  const traverse = useMissionDocSelector(
    (mission) => mission.traverses?.[traverseUuid] ?? null,
    deepEqual
  );
  const traverseRate = useMissionDocSelector((mission) => {
    const traverseInDoc = mission.traverses?.[traverseUuid];
    if (!traverseInDoc) return null;
    return calcTraverseEffectiveRate(
      traverseInDoc,
      mission.traverseRate,
      mission.evas?.[selectedEvaUuid]?.traverseRate
    );
  }, refEqual);
  const evaTraverseColor = useMissionDocSelector(
    (mission) => mission.evas?.[selectedEvaUuid]?.traverseColor ?? null,
    refEqual
  );
  const usingLGRSCoordinates = useMissionDocSelector(
    (mission) => usesGridCoordinates(mission),
    refEqual
  );
  const gridSystem = useMissionDocSelector(
    (mission) => getMissionCoordinateSystem(mission),
    deepEqual
  );

  const pathSegmentDistances = terrainProfile?.distances ?? traverse?.pathSegmentDistances ?? [];
  const pathSegmentElevations = terrainProfile?.profile?.elevationsMeters ?? null;
  const pathSegmentAbsoluteSlopes = terrainProfile?.profile?.terrainSlopesDegrees ?? null;
  const profileUnavailable = !pathSegmentElevations && terrainProfile?.status !== "idle";

  const [hoverValues, setHoverValues] = useState<MeasureHoverValues>(initHoverValues);
  const measurePaperGroupsRef: MutableRefObject<MeasurePaperGroups> = useRef(null);
  const measurePaperDataRef: MutableRefObject<MeasurePaperData> = useRef(null);
  const measureDerivedValuesRef: MutableRefObject<MeasureDerivedValues> = useRef({
    startElevationMeters: null,
    maxElevationMeters: null,
    minElevationMeters: null,
    relativeElevationsMeters: null,
    elevationGraphValues: null,
    terrainSlopeGraphValues: null,
    totalDistanceMeters: null,
    totalDurationSeconds: null,
  });
  const canvas: MutableRefObject<HTMLCanvasElement> = useRef(null);

  const drawProfile = useCallback(() => {
    paper.project.clear();
    if (!traverse) {
      paper.view.update();
      return;
    }

    const path = terrainProfile?.path ?? traverse.path ?? [];
    const pathSegmentBearings: number[] = [];
    for (let i = 1; i < path.length; i++) {
      pathSegmentBearings.push(getSegmentBearing(path[i - 1], path[i], gridSystem));
    }

    initMeasurePaperRefs(
      measurePaperDataRef,
      measurePaperGroupsRef,
      measureDerivedValuesRef,
      pathSegmentDistances,
      pathSegmentElevations,
      pathSegmentAbsoluteSlopes,
      traverseRate
    );
    setHoverValues({
      ...initHoverValues,
      totalDistanceMeters: measureDerivedValuesRef.current.totalDistanceMeters,
      totalDurationSeconds: measureDerivedValuesRef.current.totalDurationSeconds,
    });

    MeasureDrawing.drawGraphAxes(
      measurePaperDataRef,
      measurePaperGroupsRef,
      measureDerivedValuesRef
    );
    MeasureDrawing.drawTimeAxis(
      measurePaperDataRef,
      measurePaperGroupsRef,
      measureDerivedValuesRef
    );
    MeasureDrawing.drawElevationProfile(measurePaperDataRef, measureDerivedValuesRef);
    MeasureDrawing.drawPathSlope(
      measurePaperDataRef,
      measurePaperGroupsRef,
      measureDerivedValuesRef,
      slopeColorMode
    );
    MeasureDrawing.drawTerrainSlope(
      measurePaperDataRef,
      measurePaperGroupsRef,
      measureDerivedValuesRef,
      slopeColorMode
    );
    MeasureDrawing.drawMeasureSegmentDistances(
      measurePaperDataRef,
      measurePaperGroupsRef,
      pathSegmentDistances,
      pathSegmentBearings,
      usingLGRSCoordinates
    );
    MeasureDrawing.drawSegmentElevationAndSlopeLabels(
      measurePaperDataRef,
      measurePaperGroupsRef,
      pathSegmentDistances,
      pathSegmentElevations
    );
    // the distance arrays are rebuilt from the same inputs, so they are not dependencies
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traverse, terrainProfile, traverseRate, slopeColorMode, usingLGRSCoordinates, gridSystem]);

  useEffect(() => {
    drawProfile();
  }, [drawProfile]);

  useLayoutEffect(() => {
    if (isNil(paper.project) && typeof window !== "undefined") {
      paper.setup(canvas.current);
    }

    paper.view.onResize = () => drawProfile();
    paper.view.onMouseMove = throttle(
      (event: paper.MouseEvent) =>
        MeasureDrawing.drawMouseHover(
          dispatch,
          measurePaperDataRef,
          measurePaperGroupsRef,
          measureDerivedValuesRef,
          event.point,
          setHoverValues,
          traverseUuid,
          "traverse"
        ),
      15,
      { leading: true, trailing: false }
    );
    paper.view.onMouseLeave = () => {
      if (measurePaperGroupsRef.current?.hoverGroup)
        measurePaperGroupsRef.current.hoverGroup.visible = false;
      dispatch(clearMapItemHover());
      setHoverValues({
        ...initHoverValues,
        totalDistanceMeters: measureDerivedValuesRef.current.totalDistanceMeters,
        totalDurationSeconds: measureDerivedValuesRef.current.totalDurationSeconds,
      });
    };

    return () => paper.project.remove();
  }, [drawProfile, dispatch, traverseUuid]);

  // clear the map hover marker when leaving the view
  useEffect(
    () => () => {
      dispatch(clearMapItemHover());
    },
    [dispatch]
  );

  return (
    <div className={measureStyles.measureContainer} aria-label="Traverse Profile">
      <div className={measureStyles.measureBodyContainer}>
        <div className={measureStyles.measureBodyLeftContainer}>
          <div className={measureStyles.panelButtonsContainer} style={{ marginBottom: "4px" }}>
            <Button
              onClick={() => dispatch(setTimelineExpandedTraverseUuid(null))}
              label="Back to Timeline"
              style={{ width: "130px" }}
            />
          </div>
          <MeasureHoverValues hoverValues={hoverValues} />
          <SlopeLegend />
        </div>
        <div className={measureStyles.measureBodyRightContainer}>
          <div className={measureStyles.measureTabsContainer}>
            <div
              className={`${measureStyles.measureTabContainer} ${measureStyles.measureTabSelected}`}
            >
              <div className={measureStyles.measureTabLabel}>{traverse?.name ?? "Traverse"}</div>
              <div
                className={measureStyles.measureTabColorCircle}
                style={{ backgroundColor: traverse?.color || evaTraverseColor || "#03adfc" }}
              />
            </div>
          </div>
          <div className={measureStyles.measureCanvasContainer}>
            {profileUnavailable && (
              <div className={measureStyles.terrainProfileUnavailable} role="status">
                Terrain profile unavailable. Check the DEM or try again.
              </div>
            )}
            <canvas ref={canvas} data-paper-resize />
          </div>
        </div>
      </div>
    </div>
  );
};

export default TraverseProfile;
