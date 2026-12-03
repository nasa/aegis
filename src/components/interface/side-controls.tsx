import isNil from "lodash/isNil";
import styles from "./side-controls.module.css";
import type { FunctionComponent } from "react";
import { useCallback, useEffect } from "react";
import { useAppSelector, refEqual, deepEqual } from "utils/useAppSelector";
import { useAppDispatch } from "utils/useAppDispatch";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  setBottomPanelIsOpen,
  setBottomSectionSelected,
  setLeftPanelIsOpen,
  setAutoRightPanelOpen,
  setRightPanelIsOpen,
  setSectionSelected,
  setAutoBottomPanelOpen,
} from "store/interface";

import { getPaneTypes } from "components/interface/_paneTypes";
import NavTimeline from "components/interface/timeline/timeline";
import paneStyles from "../panes/global-pane-styles.module.css";
import {
  faChartArea,
  faChevronDown,
  faChevronLeft,
  faChevronRight,
  faChevronUp,
  faDiamondTurnRight,
  faFlask,
  faRuler,
} from "@fortawesome/free-solid-svg-icons";
import Measure from "./measure/measure";
import PathPlanner from "./pathPlanner/path-planner";
import { thunkSetRightPanelIsOpenIfAuto } from "store/thunk/thunkInterface";
import {
  NEWTON_COVERAGE_RECHECK_MS,
  newtonCoverageRetryMs,
  newtonCoverageKey,
  thunkAddPathPlan,
  thunkCheckNewtonCoverage,
} from "store/thunk/thunkPathPlanner";
import { newtonCoverageTooltip } from "utils/pathPlanner";
import FontFaceObserver from "fontfaceobserver";
import { setSelectedStationUuid } from "store/station";
import { selectAsPlannedStations } from "store/selectors";
import { useMissionDocSelector } from "utils/useDocSelector";

/* This control sits at the left side of the screen and loads the selected component based on the NavGutter icon selected */
export const LeftControlPanel: FunctionComponent = () => {
  const leftPanelOpen = useAppSelector((state) => state.interface.leftPanelIsOpen, refEqual);
  const interfaceStateLabel = useAppSelector(
    (state) => state.interface.sectionSelectedLabel,
    refEqual
  );

  const actionSystemVersion = useMissionDocSelector(
    (mission) => mission.actionSystemVersion,
    refEqual
  );

  const paneTypes = getPaneTypes(actionSystemVersion);

  let ActiveComponent = null;
  const paneType: PaneType = paneTypes[interfaceStateLabel as keyof PaneTypes];
  if (!isNil(paneType)) {
    ActiveComponent = paneType.leftPane;
  }

  return (
    <>
      {leftPanelOpen && (
        <div className={styles.activeComponent}>
          <ActiveComponent />
        </div>
      )}
    </>
  );
};

export const BottomControlPanel: FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const bottomPanelOpen = useAppSelector((state) => state.interface.bottomPanelIsOpen, refEqual);
  const selectedEvaUuid = useAppSelector((state) => state.eva.selectedEvaUuid, refEqual);
  const selectedBottomNavItem = useAppSelector(
    (state) => state.interface.bottomSectionSelectedLabel,
    refEqual
  );
  const autoBottomPanelOpen = useAppSelector(
    (state) => state.interface.autoBottomPanelOpen,
    refEqual
  );

  useEffect(() => {
    // Preload the canvas font; navigation may cancel its request.
    new FontFaceObserver("Inter").load().catch(() => {});
  }, []);

  const pathPlanner = useNewtonCoverage();

  // Leave the Path Planner once Newton says the mission isn't covered. An open tool stays
  // open while Newton is down; its plans show their own errors.
  useEffect(() => {
    if (selectedBottomNavItem === "pathPlanner" && pathPlanner.unsupported) {
      dispatch(setBottomSectionSelected("timeline"));
    }
  }, [selectedBottomNavItem, pathPlanner.unsupported, dispatch]);

  useEffect(() => {
    if (!autoBottomPanelOpen) return;
    if (selectedEvaUuid) {
      dispatch(setBottomPanelIsOpen(true));
    } else {
      dispatch(setBottomPanelIsOpen(false));
    }
  }, [selectedEvaUuid, dispatch, autoBottomPanelOpen]);

  return (
    <>
      {bottomPanelOpen && (
        <div className={styles.activeComponentBottom}>
          <BottomGutter />
          {selectedBottomNavItem === "timeline" ? (
            <NavTimeline />
          ) : selectedBottomNavItem === "pathPlanner" ? (
            pathPlanner.unsupported ? null : (
              <PathPlanner />
            )
          ) : (
            <Measure />
          )}
        </div>
      )}
    </>
  );
};

/* This control sits at the right side of the screen and displays the active pane for that position */
export const RightControlPanel: FunctionComponent = () => {
  const interfaceStateLabel = useAppSelector(
    (state) => state.interface.sectionSelectedLabel,
    refEqual
  );
  const rightPanelOpen = useAppSelector((state) => state.interface.rightPanelIsOpen, refEqual);

  // get the mission automerge document so we can get actionSystemVersion
  const actionSystemVersion = useMissionDocSelector(
    (mission) => mission.actionSystemVersion,
    refEqual
  );

  const paneTypes = getPaneTypes(actionSystemVersion);

  let ActiveComponent = null;
  const paneType: PaneType = paneTypes[interfaceStateLabel as keyof PaneTypes];
  if (!isNil(paneType)) {
    ActiveComponent = paneType.rightPane;
  }

  return (
    <>
      {rightPanelOpen && (
        <div className={styles.rightControl}>
          <div className={styles.activeComponentRight}>
            <ActiveComponent />
          </div>
        </div>
      )}
    </>
  );
};

export const LeftDrawerTab: FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const leftPanelOpen = useAppSelector((state) => state.interface.leftPanelIsOpen, refEqual);

  return (
    <div className={styles.drawerLeft} onClick={() => dispatch(setLeftPanelIsOpen(!leftPanelOpen))}>
      <div className={styles.drawerLeftTab}>
        <FontAwesomeIcon
          className={styles.drawerLeftIcon}
          color="white"
          icon={leftPanelOpen ? faChevronLeft : faChevronRight}
        />
        <div className={styles.drawerLeftSvg}>
          <img src="/images/drawerNub.svg" alt="Open/Close Left Panel" />
        </div>
      </div>
    </div>
  );
};

export const BottomDrawerTab: FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const bottomPanelOpen = useAppSelector((state) => state.interface.bottomPanelIsOpen, refEqual);

  return (
    <div
      className={styles.drawerBottom}
      onClick={() => {
        dispatch(setBottomPanelIsOpen(!bottomPanelOpen));
        dispatch(setAutoBottomPanelOpen(false));
      }}
    >
      <div className={styles.drawerBottomTab}>
        <FontAwesomeIcon
          className={styles.drawerBottomIcon}
          color="white"
          icon={bottomPanelOpen ? faChevronDown : faChevronUp}
        />
        <div className={styles.drawerBottomSvg}>
          <img src="/images/drawerNub.svg" alt="Open/Close Bottom Panel" />
        </div>
      </div>
    </div>
  );
};

export const RightDrawerTab: FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const rightPanelOpen = useAppSelector((state) => state.interface.rightPanelIsOpen, refEqual);

  return (
    <div
      className={styles.drawerRight}
      onClick={() => {
        dispatch(setRightPanelIsOpen(!rightPanelOpen));
        dispatch(setAutoRightPanelOpen(false));
      }}
    >
      <div className={styles.drawerRightTab}>
        <FontAwesomeIcon
          className={styles.drawerRightIcon}
          color="white"
          icon={rightPanelOpen ? faChevronRight : faChevronLeft}
        />
        <div className={styles.drawerRightSvg}>
          <img src="/images/drawerNub.svg" alt="Open/Close Right Panel" />
        </div>
      </div>
    </div>
  );
};

/**
 * Checks Newton coverage for the open mission once per mission and DEM. The Path Planner is
 * available only once Newton reports a slope map over the mission's area.
 */
function useNewtonCoverage(): {
  available: boolean;
  /** Newton answered that it can't plan for this mission. */
  unsupported: boolean;
  retry: () => void;
  tooltip: string;
} {
  const dispatch = useAppDispatch();
  const missionId = useMissionDocSelector((m) => m.id, refEqual);
  const key = useMissionDocSelector((m) => (m.id ? newtonCoverageKey(m) : null), refEqual);
  const coverage = useAppSelector((state) => state.pathPlanner.coverage, deepEqual);

  const check = useCallback(() => {
    if (missionId && key) dispatch(thunkCheckNewtonCoverage({ missionId, key }));
  }, [dispatch, missionId, key]);
  useEffect(check, [check]);

  const current = !!key && coverage.key === key;
  const answer = current ? coverage.status : null;
  // Check again in the background so the button follows Newton going down and coming back.
  useEffect(() => {
    if (!missionId || !key || (answer !== "ready" && answer !== "error")) return undefined;
    const delay = answer === "error" ? newtonCoverageRetryMs() : NEWTON_COVERAGE_RECHECK_MS;
    const timer = setInterval(
      () => dispatch(thunkCheckNewtonCoverage({ missionId, key, recheck: true })),
      delay
    );
    return () => clearInterval(timer);
  }, [dispatch, missionId, key, answer]);

  const available = answer === "ready" && !!coverage.coverage?.supported;
  return {
    available,
    unsupported: answer === "ready" && !coverage.coverage?.supported,
    // A click on the greyed-out button retries a failed check at once.
    retry: check,
    tooltip: newtonCoverageTooltip(current ? coverage : null),
  };
}

const BottomGutter: FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const selectedBottomNavItem = useAppSelector(
    (state) => state.interface.bottomSectionSelectedLabel,
    refEqual
  );
  const bottomPanelOpen = useAppSelector((state) => state.interface.bottomPanelIsOpen, refEqual);
  const pathPlanner = useNewtonCoverage();
  const hasPlans = useAppSelector((state) => state.pathPlanner.plans.length > 0, refEqual);
  let timelineIconContainerStyle = styles.iconContainer;
  let measureIconContainerStyle = styles.iconContainer;
  let pathPlannerIconContainerStyle = styles.iconContainer;
  if (bottomPanelOpen) {
    timelineIconContainerStyle =
      selectedBottomNavItem === "timeline" ? styles.iconContainerSelected : styles.iconContainer;
    measureIconContainerStyle =
      selectedBottomNavItem === "measure" ? styles.iconContainerSelected : styles.iconContainer;
    pathPlannerIconContainerStyle =
      selectedBottomNavItem === "pathPlanner" ? styles.iconContainerSelected : styles.iconContainer;
  }
  if (!pathPlanner.available) pathPlannerIconContainerStyle = styles.iconContainerDisabled;

  return (
    <div className={styles.bottomGutter}>
      <div className={timelineIconContainerStyle}>
        <div
          className={styles.icon}
          style={{ color: "var(--grey5)" }}
          data-tooltip-id="aegis-tooltip"
          data-tooltip-content={"Timeline"}
          onClick={() => {
            if (!bottomPanelOpen) dispatch(setBottomPanelIsOpen(true));
            dispatch(setBottomSectionSelected("timeline"));
          }}
        >
          <FontAwesomeIcon icon={faChartArea} size="lg" />
        </div>
      </div>
      <div className={measureIconContainerStyle}>
        <div
          className={styles.icon}
          style={{ color: "var(--grey5)" }}
          data-tooltip-id="aegis-tooltip"
          data-tooltip-content={"Measurements"}
          onClick={() => {
            if (!bottomPanelOpen) dispatch(setBottomPanelIsOpen(true));
            dispatch(setBottomSectionSelected("measure"));
          }}
        >
          <FontAwesomeIcon icon={faRuler} size="lg" />
        </div>
      </div>
      <div className={pathPlannerIconContainerStyle}>
        <div
          className={styles.icon}
          style={{ color: "var(--grey5)" }}
          role="button"
          aria-label="Newton Path Planner"
          aria-disabled={!pathPlanner.available}
          data-testid="path-planner-gutter-button"
          data-tooltip-id="aegis-tooltip"
          data-tooltip-content={pathPlanner.tooltip}
          onClick={() => {
            if (!pathPlanner.available) {
              pathPlanner.retry();
              return;
            }
            if (!bottomPanelOpen) dispatch(setBottomPanelIsOpen(true));
            dispatch(setBottomSectionSelected("pathPlanner"));
            // Open with a path planned, without needing +.
            if (!hasPlans) dispatch(thunkAddPathPlan());
          }}
        >
          <FontAwesomeIcon icon={faDiamondTurnRight} size="lg" />
          <FontAwesomeIcon
            className={styles.experimentalBadge}
            icon={faFlask}
            data-testid="path-planner-experimental-badge"
          />
        </div>
      </div>
    </div>
  );
};

export const NavGutter: FunctionComponent<{ selectedNavItem: InterfaceSection }> = ({
  selectedNavItem,
}) => {
  const dispatch = useAppDispatch();
  const bottomPanelOpen = useAppSelector((state) => state.interface.bottomPanelIsOpen, refEqual);
  const selectedPoiUuid = useAppSelector((state) => state.poi.selectedPoiUuid, refEqual);
  const selectedPresetUuid = useAppSelector((state) => state.preset.selectedPresetUuid, refEqual);
  const selectedStationUuid = useAppSelector(
    (state) => state.station.selectedStationUuid,
    refEqual
  );
  const asPlannedStationUuids = useMissionDocSelector(
    (mission) => selectAsPlannedStations(mission).map((s) => s.uuid),
    deepEqual
  );
  const selectedEvaSequenceItemUuid = useAppSelector(
    (state) => state.eva.selectedEvaSequenceItemUuid,
    refEqual
  );
  const selectedEvaUuid = useAppSelector((state) => state.eva.selectedEvaUuid, refEqual);
  const actionSystemVersion = useMissionDocSelector(
    (mission) => mission.actionSystemVersion,
    refEqual
  );

  const paneTypes = getPaneTypes(actionSystemVersion);

  const selectedPaneType: PaneType = paneTypes[selectedNavItem as keyof PaneTypes];

  return (
    <div className={styles.iconGutterContainer}>
      <div className={styles.iconGutter}>
        {/* Loop through all of the paneTypes and draw them on the gutter */}
        {Object.keys(paneTypes).map((interfaceSection: InterfaceSection) => {
          const pane: PaneType = paneTypes[interfaceSection as keyof PaneTypes];
          return (
            <div
              key={interfaceSection}
              className={
                selectedNavItem === interfaceSection
                  ? styles.iconContainerSelected
                  : styles.iconContainer
              }
              aria-label={`${interfaceSection} Section`}
            >
              <div
                className={styles.icon}
                style={{ color: pane.color }}
                data-tooltip-id="aegis-tooltip"
                data-tooltip-content={pane.title}
                onClick={() => {
                  dispatch(setLeftPanelIsOpen(true));
                  dispatch(setSectionSelected(interfaceSection));
                  switch (interfaceSection) {
                    case "mission":
                      dispatch(thunkSetRightPanelIsOpenIfAuto(true));
                      break;
                    case "preset":
                      dispatch(thunkSetRightPanelIsOpenIfAuto(selectedPresetUuid !== null));
                      break;
                    case "poi":
                      dispatch(thunkSetRightPanelIsOpenIfAuto(selectedPoiUuid !== null));
                      break;
                    case "station":
                      // scenario: executed station is selected in eva section. tab to station section.
                      //  need to update right station panel to be blank because executed station is not in station section
                      if (!asPlannedStationUuids.includes(selectedStationUuid)) {
                        dispatch(setSelectedStationUuid(null));
                        dispatch(thunkSetRightPanelIsOpenIfAuto(false));
                      } else {
                        dispatch(thunkSetRightPanelIsOpenIfAuto(selectedStationUuid !== null));
                      }

                      break;
                    case "evas":
                      dispatch(
                        thunkSetRightPanelIsOpenIfAuto(
                          !!selectedEvaUuid || !!selectedEvaSequenceItemUuid
                        )
                      );
                      // scenario: as-planned station is selected in station section. tab to eva section where a executed-station was previously selected
                      //  need to update right station panel to show sequence item station
                      if (selectedEvaSequenceItemUuid) {
                        dispatch(setSelectedStationUuid(selectedEvaSequenceItemUuid));
                      }
                      break;
                  }
                }}
              >
                {pane.icon && <FontAwesomeIcon icon={pane.icon} size="lg" />}
                {pane.svgComponent &&
                  (() => {
                    const SvgComponent = pane.svgComponent;
                    return (
                      <SvgComponent
                        fill={pane.color}
                        className={paneStyles.iconSvg}
                        style={
                          {
                            width: "30px",
                            height: "30px",
                            color: pane.color,
                          } as React.CSSProperties
                        }
                      />
                    );
                  })()}
              </div>
            </div>
          );
        })}
      </div>

      {!bottomPanelOpen && !selectedPaneType.fullScreen && <BottomGutter />}
    </div>
  );
};

export const RightTabs: FunctionComponent<{
  selectedRightNavItem: string;
  panelTypes: PanelTypes;
  dispatchFunction: Function;
}> = ({ selectedRightNavItem, panelTypes, dispatchFunction }) => {
  const dispatch = useAppDispatch();
  return (
    <div className={paneStyles.rightIconRow}>
      {Object.keys(panelTypes).map((panelType) => {
        return (
          <div
            key={panelType}
            className={
              selectedRightNavItem === panelType
                ? paneStyles.rightIconContainerSelectedTab
                : paneStyles.rightIconContainer
            }
            role="button"
            tabIndex={0}
            aria-label={panelType}
            aria-description={
              panelTypes[panelType].statusDescription
                ? `${panelTypes[panelType].title}: ${panelTypes[panelType].statusDescription}`
                : panelTypes[panelType].title
            }
            aria-pressed={selectedRightNavItem === panelType}
            onClick={() => dispatch(dispatchFunction(panelType))}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                dispatch(dispatchFunction(panelType));
              }
            }}
          >
            <div
              className={paneStyles.rightIcon}
              style={{
                color:
                  selectedRightNavItem === panelType
                    ? panelTypes[panelType].selectedColor
                    : panelTypes[panelType].unselectedColor || "white",
              }}
              data-tooltip-id="aegis-tooltip"
              data-tooltip-content={panelTypes[panelType].title}
            >
              {panelTypes[panelType].icon && (
                <FontAwesomeIcon icon={panelTypes[panelType].icon} size="lg" />
              )}
              {panelTypes[panelType].svgComponent &&
                (() => {
                  // render the svg component provided
                  const SvgComponent = panelTypes[panelType].svgComponent;
                  return (
                    <SvgComponent
                      fill={
                        selectedRightNavItem === panelType
                          ? panelTypes[panelType].selectedColor
                          : panelTypes[panelType].unselectedColor || "white"
                      }
                      className={paneStyles.iconSvg}
                    />
                  );
                })()}
            </div>
          </div>
        );
      })}
    </div>
  );
};
