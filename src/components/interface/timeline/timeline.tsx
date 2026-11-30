import { getPlanetRadius } from "utils/planets";
import paper from "paper";
import type { FunctionComponent, MutableRefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppSelector, refEqual, deepEqual, shallowEqual } from "utils/useAppSelector";

import styles from "./timeline.module.css";
import { getDistanceBetweenTwoCoordinates } from "utils/mapping/geoMath";
import { useAppDispatch } from "utils/useAppDispatch";
import { clearMapItemHover } from "store/hover";
import { setTimelineExpandedTraverseUuid } from "store/interface";
import throttle from "lodash/throttle";
import isNil from "lodash/isNil";
import { STM_Coverage } from "components/panes/stm-legacy/stm-legacy-coverage";
import * as TimelineDrawing from "./timeline-drawing";
import { thunkSelectEVASequenceItem } from "store/thunk/crossThunk";
import { initGraphItemsRef, initPaperRefs } from "./timeline-init";
import TimelineHoverValues from "./timeline-hover";
import { selectEvaActions, selectEvaStations, selectEvaTraverses } from "store/selectors";
import { useMissionDocSelector } from "utils/useDocSelector";
import { setSelectedPosEntryUuid } from "store/rex";
import PetInterval from "../../page/petInterval";
import { getStmUuids } from "store/storeUtils/store";
import {
  getCalcFieldsForStation,
  getCalcFieldsForTraverse,
} from "store/processing/calculatedFields";
import { processEvaDataFromStore } from "./common-timeline";
import { useMapMenuContext } from "../map/MapMenuProvider";

/**
 * Renders the navigation timeline presented at the bottom of the window
 */
const NavTimeline: FunctionComponent = () => {
  const terrainProfiles = useAppSelector(
    (state) => ({ ...state.terrainProfiles.profiles, ...state.terrainProfiles.previews }),
    shallowEqual
  );

  const dispatch = useAppDispatch();
  const partialMission = useMissionDocSelector(
    (mission) => ({
      walkbackRate: mission.walkbackRate,
      traverseRate: mission.traverseRate,
      demResolution: mission.demResolution,
      defaultEvaDuration: mission.defaultEvaDuration,
      landerLocation: mission.landerLocation,
      planet: mission.planet,
      landerElevationMeters: mission.landerElevationMeters,
      actionSystemVersion: mission.actionSystemVersion,
    }),
    deepEqual
  );

  const selectedRexUuid = useAppSelector((state) => state.rex.selectedRexUuid, refEqual);
  const selectedEvaUuid = useAppSelector((state) => state.eva.selectedEvaUuid, refEqual);
  const selectedRex = useMissionDocSelector(
    (mission) => (selectedRexUuid ? mission.rexes?.[selectedRexUuid] : null),
    deepEqual
  );
  const selectedEva = useMissionDocSelector(
    (mission) => (selectedEvaUuid ? mission.evas?.[selectedEvaUuid] : null),
    deepEqual
  );
  const selectedEvaSequenceItemUuid = useAppSelector(
    (state) => state.eva.selectedEvaSequenceItemUuid,
    refEqual
  );
  const selectedPosEntryUuid = useAppSelector((state) => state.rex.selectedPosEntryUuid, refEqual);
  const allActionRecords = useMissionDocSelector((mission) => mission.actions, deepEqual);
  const evaActions = useMissionDocSelector(
    (mission) => selectEvaActions(mission.actions, mission.evas?.[selectedEvaUuid]),
    deepEqual
  );
  const evaStations = useMissionDocSelector(
    (mission) => selectEvaStations(mission, selectedEvaUuid),
    deepEqual
  );
  const evaTraverses = useMissionDocSelector(
    (mission) => selectEvaTraverses(mission, selectedEvaUuid),
    deepEqual
  );
  const runningRex = useMissionDocSelector((mission) => {
    if (!mission?.rexes) return null;
    return Object.values(mission.rexes).find((r) => r.isRunning) ?? null;
  }, deepEqual);
  const display = useMapMenuContext();

  const stationCalculatedFieldsInSelectedEva = useMemo(() => {
    const eva = selectedEva;
    const stationsInEvaSequence = eva?.sequence
      ? eva.sequence.filter((s) => s.type === "station")
      : [];
    const allStationCalculatedFields: StationCalculatedFields[] = [];
    for (const stationSeqItem of stationsInEvaSequence) {
      const station = evaStations.find((s) => s.uuid === stationSeqItem.uuid);
      const stationActions = Object.values(allActionRecords).filter(
        (a) => a.stationUuid === stationSeqItem.uuid && a.enabled
      );
      allStationCalculatedFields.push(
        getCalcFieldsForStation({
          terrainProfiles,
          station,
          missionWalkbackRate: partialMission.walkbackRate,
          stationActions,
        })
      );
    }
    return allStationCalculatedFields;
  }, [terrainProfiles, selectedEva, evaStations, allActionRecords, partialMission.walkbackRate]);
  const traverseCalculatedFieldsInSelectedEva = useMemo(() => {
    const eva = selectedEva;
    const traversesInEvaSequence = eva?.sequence
      ? eva.sequence.filter((s) => s.type === "traverse")
      : [];
    const allTraverseCalculatedFields: TraverseCalculatedFields[] = [];
    for (const traverseSeqItem of traversesInEvaSequence) {
      const traverse = evaTraverses.find((traverse) => traverse.uuid === traverseSeqItem.uuid);
      const traverseEva = selectedEva; // traverse is always in the selected eva
      const traverseActions = Object.values(allActionRecords).filter(
        (a) => a.traverseUuid === traverse?.uuid && a.enabled
      );
      allTraverseCalculatedFields.push(
        getCalcFieldsForTraverse({
          terrainProfiles,
          traverse,
          missionTraverseRate: partialMission.traverseRate,
          evaTraverseRate: traverseEva?.traverseRate,
          traverseActions,
        })
      );
    }
    return allTraverseCalculatedFields;
  }, [terrainProfiles, selectedEva, evaTraverses, allActionRecords, partialMission.traverseRate]);

  const showDistanceFromLander = useAppSelector(
    (state) => state.interface.timelineShowDistanceFromLander,
    refEqual
  );
  const showElevation = useAppSelector((state) => state.interface.timelineShowElevation, refEqual);
  const slopeColorMode = useAppSelector((state) => state.interface.slopeColorMode, refEqual);

  const canvas: MutableRefObject<HTMLCanvasElement> = useRef(null);
  const paperDataRef: MutableRefObject<PaperData> = useRef(null);
  const storeRef: MutableRefObject<EvaCalculated_PaperJS> = useRef(null);
  const paperGroupsRef: MutableRefObject<PaperGroups> = useRef(null);
  const posRef: MutableRefObject<PosEntry_PaperJS[]> = useRef(null);
  const graphSequenceItems: MutableRefObject<GraphSequenceItems> = useRef(null);
  const flattenedGraphData: MutableRefObject<GraphData> = useRef(null);

  const initHoverValues: TimelineHoverValues = {
    distanceFromLanderMeters: null,
    elevationMeters: null,
    pathGradeDegrees: null,
    terrainSlopeDegrees: null,
    walkbackDistanceFromLanderMeters: null,
    walkbackElevationMeters: null,
  };
  const [hoverValues, setHoverValues] = useState<TimelineHoverValues>(initHoverValues);

  //gather stm states
  const completedSTMs: string[][] = [];
  const inProgressSTMs: string[][] = [];
  const coveredSTMs: string[][] = [];

  evaActions?.forEach((action) => {
    if (action.enabled) {
      coveredSTMs.push(getStmUuids(action.stmPriorities));
      if (runningRex?.actionEntries) {
        const rexStatus = runningRex.actionEntries[action.uuid]?.rexStatus;
        if (rexStatus === "complete") {
          completedSTMs.push(getStmUuids(action.stmPriorities));
        } else if (rexStatus === "in-progress") {
          inProgressSTMs.push(getStmUuids(action.stmPriorities));
        }
      }
    }
  });

  // used to update the PET value via the PetInterval component
  const [runningRexPetTime, setRunningRexPetTime] = useState("");

  /**
   * Populate storeRefs with all our store information so paper.js can read it.
   * Perform additional calculations required for drawing, such as subdividing any paths
   */
  const processEvaDataFromStoreCallback = useCallback(() => {
    processEvaDataFromStore({
      terrainProfiles,
      storeRef,
      partialMission,
      selectedEva,
      evaStations,
      evaTraverses,
      stationCalculatedFieldsInSelectedEva,
      traverseCalculatedFieldsInSelectedEva,
      selectedRex,
    });
  }, [
    terrainProfiles,
    storeRef,
    partialMission,
    selectedEva,
    evaStations,
    evaTraverses,
    stationCalculatedFieldsInSelectedEva,
    traverseCalculatedFieldsInSelectedEva,
    selectedRex,
  ]);

  /**
   * Populate posRef
   */
  const processPosEntriesFromStore = useCallback(() => {
    if (!partialMission || !selectedRex) return;
    const posForPaper: PosEntry_PaperJS[] = [];

    // check if there is a filter on positions by source
    const mapDisplayPosUuids = display.submenuPos.sourceUuids;
    const posEntries = selectedRex.posEntries ?? [];
    const selectedPos = mapDisplayPosUuids.length
      ? posEntries.filter((pos) => mapDisplayPosUuids.includes(pos.posSourceUuid))
      : posEntries;

    for (const posEntry of selectedPos || []) {
      const distFromLander = getDistanceBetweenTwoCoordinates(
        partialMission.landerLocation,
        posEntry.location,
        getPlanetRadius(partialMission)
      );
      posForPaper.push({ ...posEntry, distanceFromLanderMeters: distFromLander });
    }
    posRef.current = posForPaper;
  }, [display.submenuPos.sourceUuids, partialMission, selectedRex]);

  /**
   * Main function to draw the timeline. All the paper drawing happens here
   */
  const drawTimeline = useCallback(async () => {
    //clear project and initialize paper refs and data for drawing
    paper.project.clear();

    processEvaDataFromStoreCallback(); //loads data into the storeRef
    initPaperRefs(paperDataRef, paperGroupsRef, storeRef);
    initGraphItemsRef(paperDataRef, storeRef, graphSequenceItems, flattenedGraphData);

    //draw the graph axis (even if no EVA is selected)
    TimelineDrawing.drawGraphAxis(paperDataRef, storeRef);
    //draw pet line for selected rex.
    const rexPetTimeToDraw =
      runningRex?.uuid === selectedRex?.uuid
        ? runningRexPetTime // draw the ticking time
        : selectedRex?.petValueAtStartStop; // draw the static time at the start/stop of the rex
    TimelineDrawing.drawPetLine(
      paperDataRef,
      paperGroupsRef,
      rexPetTimeToDraw,
      selectedRex?.petRunning
    );
    //draw all the things
    if (selectedEva) {
      TimelineDrawing.drawSequenceBottomSection(
        paperDataRef,
        paperGroupsRef,
        storeRef,
        graphSequenceItems,
        selectedEvaSequenceItemUuid,
        slopeColorMode
      );
      if (showDistanceFromLander) {
        TimelineDrawing.drawLanderDistanceGraph(paperDataRef, graphSequenceItems);
      }
      if (showElevation && storeRef.current.landerElevationMeters) {
        TimelineDrawing.drawElevationProfile(paperDataRef, graphSequenceItems);
      }
      TimelineDrawing.drawWalkbacks(paperDataRef, graphSequenceItems, selectedEvaSequenceItemUuid);
      TimelineDrawing.drawWalkbackElevations(
        paperDataRef,
        graphSequenceItems,
        selectedEvaSequenceItemUuid
      );
    }

    // only draw crew pos if the eva we've selected matches the rex's eva
    if (selectedRex && selectedEva?.uuid === selectedRex.evaUuid) {
      processPosEntriesFromStore();
      TimelineDrawing.drawPositionMarkers(
        paperDataRef,
        paperGroupsRef,
        posRef,
        selectedPosEntryUuid
      );
    }
    // do not include rexPetTime in the dependencies array
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedEva,
    selectedRex,
    selectedRex,
    selectedEvaSequenceItemUuid,
    showDistanceFromLander,
    showElevation,
    slopeColorMode,
    graphSequenceItems,
    selectedPosEntryUuid,
    runningRexPetTime,
    processEvaDataFromStoreCallback, //this will trigger if the storeRef changes
    processPosEntriesFromStore, //this will trigger if the posRef changes
  ]);

  //handle pet rex seconds moving during rex and blink
  useEffect(() => {
    if (!runningRexPetTime || !paperGroupsRef?.current?.petLine?.firstChild) return;

    TimelineDrawing.drawPetLine(
      paperDataRef,
      paperGroupsRef,
      runningRexPetTime,
      selectedRex?.petRunning
    );
    /* TODO #920*/
    // eslint-disable-next-line react-hooks/refs
  }, [runningRexPetTime, paperGroupsRef?.current?.petLine, selectedRex]);

  //redraw entire timeline
  useEffect(() => {
    if (storeRef?.current)
      storeRef.current.selectedEvaSequenceItemUuid = selectedEvaSequenceItemUuid;
    drawTimeline();
  }, [
    // draw timeline also has a lot of dependencies that will also trigger a redraw
    // since drawTimeline is a dependency listed here
    drawTimeline,
    selectedEvaSequenceItemUuid,
  ]);

  /**
   * Event listeners for the paper canvas with state dependencies
   */
  useEffect(() => {
    const onMouseMove = (event: paper.MouseEvent) => {
      //handles on mouse move over the paper canvas
      TimelineDrawing.drawMouseHover(
        dispatch,
        paperDataRef,
        paperGroupsRef,
        storeRef,
        graphSequenceItems,
        flattenedGraphData,
        event.point,
        setHoverValues,
        partialMission?.landerElevationMeters,
        selectedEvaUuid
      );
    };
    const view = paper.view;
    view.onMouseMove = throttle(onMouseMove, 15, {
      leading: true,
      trailing: false,
    });
    return () => {
      view.onMouseMove = null;
      dispatch(clearMapItemHover());
    };
  }, [dispatch, partialMission?.landerElevationMeters, selectedEvaUuid]);
  useEffect(() => {
    paper.view.onResize = function () {
      drawTimeline();
    };
  }, [drawTimeline]);

  // Initialize the timeline canvas and project on first render
  useLayoutEffect(() => {
    if (isNil(paper.project) && typeof window !== "undefined") {
      paper.setup(canvas.current);
    }

    // the event listeners that don't require any dependencies can be defined here
    paper.view.onMouseLeave = () => {
      paperGroupsRef.current.hoverLine.visible = false;
      dispatch(clearMapItemHover());

      //clear hover values
      setHoverValues(initHoverValues);
    };
    paper.view.onClick = function (event: paper.MouseEvent) {
      //handle click on crew pos
      let selectedPosEntryUuid: string = null;
      for (const posDrawing of paperGroupsRef.current.positionMarkers.children) {
        if (posDrawing.contains(new paper.Point(event.point.x, event.point.y))) {
          selectedPosEntryUuid = posDrawing.name;
          break;
        }
      }
      if (selectedPosEntryUuid) {
        dispatch(setSelectedPosEntryUuid(selectedPosEntryUuid));
        dispatch(thunkSelectEVASequenceItem({ sequenceItemUuid: null }));
        return;
      }

      // handle click on sequence item
      //determine what sequence item the x coordinate is in
      let sequenceUuid: string = null;
      for (const bkgBlock of paperGroupsRef.current.graphBkg.children) {
        if (
          bkgBlock.contains(
            new paper.Point(event.point.x, paperDataRef.current.paperVars.timelineTop + 1)
          )
        ) {
          //add 1 so the y point would be inside the block
          sequenceUuid = bkgBlock.name;
          break;
        }
      }
      //set selected uuid if we have one
      if (sequenceUuid) {
        dispatch(setSelectedPosEntryUuid(null));
        dispatch(thunkSelectEVASequenceItem({ sequenceItemUuid: sequenceUuid }));
        return;
      }
    };
    //double-clicking a traverse expands it across the whole bottom panel
    paper.view.onDoubleClick = function (event: paper.MouseEvent) {
      const bkgBlock = paperGroupsRef.current.graphBkg.children.find((block) =>
        block.contains(
          new paper.Point(event.point.x, paperDataRef.current.paperVars.timelineTop + 1)
        )
      );
      const sequenceItem = storeRef.current?.sequenceItems?.find(
        (item) => item.uuid === bkgBlock?.name
      );
      if (sequenceItem?.type !== "traverse") return;
      dispatch(clearMapItemHover());
      dispatch(setTimelineExpandedTraverseUuid(sequenceItem.uuid));
    };

    return () => paper.project.remove();
    // do not include initHoverValues in the dependencies array
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const canvasElement = canvas.current;
    const container = canvasElement?.parentElement;
    if (!canvasElement || !container) return;

    let animationFrame: number | null = null;
    const resizeCanvas = () => {
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        animationFrame = null;
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (
          width <= 0 ||
          height <= 0 ||
          (paper.view.size.width === width && paper.view.size.height === height)
        ) {
          return;
        }
        paper.view.viewSize = new paper.Size(width, height);
      });
    };

    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(container);
    resizeCanvas();

    return () => {
      resizeObserver.disconnect();
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
    };
  }, []);

  // populated the flattenedGraphData ref walkback data based on the selected station
  useEffect(() => {
    if (!flattenedGraphData?.current) return;
    if (selectedEvaSequenceItemUuid) {
      if (!graphSequenceItems || !graphSequenceItems.current[selectedEvaSequenceItemUuid]) return;
      flattenedGraphData.current.walkbackDistanceFromLanderXY =
        graphSequenceItems.current[selectedEvaSequenceItemUuid].walkbackDistanceFromLanderXY;
      flattenedGraphData.current.walkbackElevationXY =
        graphSequenceItems.current[selectedEvaSequenceItemUuid].walkbackElevationXY;
    } else {
      flattenedGraphData.current.walkbackDistanceFromLanderXY = [];
      flattenedGraphData.current.walkbackElevationXY = [];
    }
  }, [selectedEvaSequenceItemUuid, graphSequenceItems, flattenedGraphData]);

  return (
    <div className={styles.timelineContainer}>
      <PetInterval
        runningRex={runningRex}
        rexPetTime={runningRexPetTime}
        setRexPetTime={setRunningRexPetTime}
      />
      <TimelineHoverValues hoverValues={hoverValues} />
      <div className={styles.canvasContainer}>
        <div className={styles.timelineBodyItem}>
          <canvas ref={canvas} data-paper-resize />
        </div>
      </div>
      {partialMission.actionSystemVersion === 1 && (
        <div className={styles.timelineRight}>
          <STM_Coverage
            stmUuidsByActionUuid={coveredSTMs}
            horizontal={false}
            completedStmUuidsByAction={completedSTMs}
            inProgressStmUuidsByAction={inProgressSTMs}
          />
        </div>
      )}
    </div>
  );
};

export default NavTimeline;
