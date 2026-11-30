interface HoverState {
  timelineTime: { evaUuid: string; elapsedSeconds: number } | null;
  timelineSeqItemUuid: string; //when hovering over the timeline
  leftPanelHoverItemUuid: string;
  mapItemUuid: string;
  mapItemType: MapItemType;
  posEntryItemUuid: string;
  sequenceItemPercentElapsed: number; //when hovering over the timeline, represents % duration elapsed for that sequence item at that point in time
  measurementUuid: string;
  measurementPercentDistance: number;
}

interface MissionState {
  selectedRightNavItem: string;
  /**
   * Single global edit-mode flag. When true, edit mode is on for mission, eva,
   * traverse, station, poi, rex, and action sections.
   */
  isInEditMode: boolean;
  automergeUrl: string;
}

interface UserState {
  isLoggedIn: boolean;
  appUser: AppUser;
  missionPerms: Permission;
  launchpadUser: LaunchpadUser;
}

interface MapState {
  mapDirective: MapDirective;
  /**
   * Original location(s) captured before a map edit begins, so a Cancel can
   * revert the item back to its pre-edit state.
   */
  originalPoints: AEGISPoint[];
  measureInitialCoords: AEGISPoint[];
  gridCornerPoint: MissionGridPoint;
}

interface EvaState {
  selectedEvaRightNavItem: string;
  selectedEvaUuid: string;
  selectedEvaSequenceItemUuid: string;
  expandedEvaUuids: string[];
  evaDropdownUIStates: EvaDropdownUIStates;
  showRunningRexOnly: boolean;
  runningRexExpanded: boolean;
}

interface EvaDropdownUIStates {
  [asPlannedEvaUuid: string]: string; // Maps EVA UUIDs to the currently selected dropdown item uuid
}

interface TraverseState {
  selectedTraverseRightNavItem: string;
}

interface PoiState {
  selectedPoiUuid: string;
  selectedRightNavItem: string;
}

interface PresetState {
  selectedPresetUuid: string;
  selectedRightNavItem: string;
  presetLayersUIStates: LayersUIStates;
  presetCirclesUIStates: CirclesUIStates;
  presetPreviewTime: string;
}

interface STMViewExpandedItem {
  uuid: string;
  type: ActionType | "level3" | "action";
}

type InterfaceSection =
  "mission" | "preset" | "poi" | "station" | "evas" | "stmViewer" | "stmRules" | "reports";
type BottomInterfaceSection = "timeline" | "measure";
type SlopeColorMode = "standard" | "colorblind";
interface InterfaceState {
  sectionSelectedLabel: InterfaceSection;
  bottomSectionSelectedLabel: BottomInterfaceSection;
  leftPanelIsOpen: boolean;
  rightPanelIsOpen: boolean;
  bottomPanelIsOpen: boolean;
  mapMenuIsOpen: boolean;
  rexMenuIsMinimized: boolean;
  autoRightPanelOpen: boolean;
  autoBottomPanelOpen: boolean;
  elevationPendingItemUuids: string[];
  timelineShowDistanceFromLander: boolean;
  timelineShowElevation: boolean;
  timelineExpandedTraverseUuid: string | null; //traverse shown across the whole bottom panel
  slopeColorMode: SlopeColorMode;
  foldersInterface: FoldersInterfaceState;
}

interface ConnectionState {
  socketStatus: ClientSocketStatus;
  browserConnectionStatus: ConnectionStatus;
  automergeConnectionStatus: ConnectionStatus;
  clientAppVersion: AppVersion;
}

interface STMState {
  stmViewExpandedItems: STMViewExpandedItem[];
  stmViewSelectedEvas: string[];
  stmViewSelectedActionTypes: ActionType[];
  stmViewExpandTopTiers: boolean;
  stmViewShowCrosshairs: boolean;
  stmViewHoveredTopItem: string | null;
  stmViewHoveredLeftItem: string | null;
  stmRulesSelectedRexes: string[];
  // v2 STM Satisfaction Rules pane (tabs). Deliberately separate from the legacy
  // v1 stmView* state above — v1 and v2 never share UI state. The column-report
  // UI/derived state (EVA STM Coverage, EVA Comparison) now lives in the `report`
  // slice, keyed by report id — see ReportState.
  stmRulesActiveTab: StmRulesTab;
  stmRulesSelectedStmUuid: string | null;
  stmRulesSelectedRuleUuid: string | null;
  stmRulesTierExpansion: StmRulesTierExpansion;
}

/**
 * UI + derived state for the column-family reports (EVA STM Coverage, EVA
 * Comparison, Mission Priorities). These reports share the same column header
 * band, grouping, expansion, baseline + diff grammar and controls, so they
 * share this shape. The per-report instances are kept apart in ReportState so
 * each tab keeps its own baseline/diff/hidden/expanded columns and derived data.
 */
interface ColumnReportState {
  baselineColumnKey: string | null;
  diffMode: boolean;
  differencesOnly: boolean;
  rexStatusFilter: RexStatusFilter;
  hiddenColumns: string[];
  expandedColumns: string[];
  hoveredTopItem: string | null;
  hoveredLeftItem: string | null;
  drilldownWidth: number;
  // Drilldown diff filter: hide matched rows, show only plus/minus rows.
  drilldownChangesOnly: boolean;
  // Currently-selected cell (drives the coverage / mission-priorities drilldown panel).
  cellSelection: StmCoverageCellSelection;
  // Derived data, computed once in the report page from the mission doc + the
  // stm slice and mirrored here so the grid components can read it without
  // prop-drilling. coverageByColumnKey is used by EVA STM Coverage;
  // metricsByColumnKey by EVA Comparison; priorityCoverageByColumnKey by
  // Mission Priorities.
  visibleColumns: EvaReportColumn[];
  resolvedBaselineKey: string | null;
  sequenceByColumnKey: { [columnKey: string]: StmCoverageSequenceItem[] };
  // Left-axis row ids to show when "differences only" is on; null = show all.
  // (level3 uuids for coverage, metric-row ids for comparison, priority uuids
  // for mission priorities.) Array, not Set, to keep the store serializable.
  visibleRowIds: string[] | null;
  coverageByColumnKey: {
    [columnKey: string]: { [stmUuid: string]: StmCoverageLevel3 };
  };
  metricsByColumnKey: { [columnKey: string]: EvaComparisonColumnValues };
  priorityCoverageByColumnKey?: {
    [columnKey: string]: { [priorityUuid: string]: MissionPriorityCellCoverage };
  };
  includeDisabledActions?: boolean;
  collapsedPriorityCategories?: string[];
}

/** Patch pushed into a column report each render by its page's derived-data effect. */
type ColumnReportDerivedData = {
  visibleColumns: EvaReportColumn[];
  resolvedBaselineKey: string | null;
  sequenceByColumnKey: { [columnKey: string]: StmCoverageSequenceItem[] };
  visibleRowIds: string[] | null;
  coverageByColumnKey?: { [columnKey: string]: { [stmUuid: string]: StmCoverageLevel3 } };
  metricsByColumnKey?: { [columnKey: string]: EvaComparisonColumnValues };
  priorityCoverageByColumnKey?: {
    [columnKey: string]: { [priorityUuid: string]: MissionPriorityCellCoverage };
  };
};

/** Which set of EVAs the POI Traceability report is scoped to. */
type PoiTraceScope =
  | { type: "all" }
  | { type: "campaignPlanned"; campaignUuid: string }
  | { type: "campaignExecuted"; campaignUuid: string };

/** UI state for the POI Traceability report (its own report-slice slot). */
interface PoiTraceState {
  selectedPoiUuid: string | null;
}

type ColumnReportId = "stmCoverage" | "comparison" | "missionPriorities";
type ReportId = ColumnReportId | "poiTrace";
type ReportsTab = "coverage" | "comparison" | "poiTrace" | "missionPriorities";

/** All Reports-pane UI/derived state, keyed by report id. */
interface ReportState {
  activeTab: ReportsTab;
  stmCoverage: ColumnReportState;
  comparison: ColumnReportState;
  missionPriorities: ColumnReportState;
  poiTrace: PoiTraceState;
}

interface StationState {
  selectedStationUuid: string;
  selectedRightNavItem: string;
  stationCirclesUIStates: CirclesUIStates;
}

interface ActionState {
  actionsExpanded: string[];
}

interface RexState {
  selectedRexUuid: string;
  selectedPosEntryUuid: string;
  expandedPosEntryUuid: string | null;
  posEntryInEdit: PosEntryInEdit | null;
}

interface Measurement {
  uuid: string;
  createdAt: string;
  color: string;
  path: AEGISPoint[];
  pathSegmentDistances: number[]; //meters
  pathSegmentElevations: number[][] | null; //meters
  pathSegmentAbsoluteSlopes: (number | null)[][] | null; //degrees
  pathSegmentBearings: number[]; //degrees
  traverseRate: number | null; //km/h; when set, the graph shows traverse time
}

interface MeasureState {
  measurements: Measurement[];
  selectedMeasurementUuid: string;
}

interface WholeStoreState {
  terrainProfiles: TerrainProfilesState;
  hover: HoverState;
  mission: MissionState;
  user: UserState;
  map: MapState;
  eva: EvaState;
  traverse: TraverseState;
  poi: PoiState;
  preset: PresetState;
  interface: InterfaceState;
  connection: ConnectionState;
  stm: STMState;
  report: ReportState;
  station: StationState;
  action: ActionState;
  rex: RexState;
  measure: MeasureState;
  asset: AssetState;
}

type ReportItem = {
  message: string;
  type: "error" | "warning" | "info";
};

type CalculatedFields = {
  uuid: string;
  reportItems: ReportItem[];
};

type ActionsCalculatedFields = {
  /** Straight sum of all actions regardless of crew assignment */
  totalActionTime: number;
  totalEv1Time: number;
  totalEv2Time: number;
  /** Total time of actions that do not have crew assigned */
  totalUnassignedTime: number;
  /** Max between EV1 and EV2 times */
  totalDwellTime: number;
  actionCount: number;
  totalMass: number;
  /** Combined equipment usage across all the actions */
  totalEquipmentItems: EquipmentItemUsages;
};

type LocationCalculatedFields = CalculatedFields & ActionsCalculatedFields;

type PoiCalculatedFields = CalculatedFields & ActionsCalculatedFields;

type StationCalculatedFields = CalculatedFields &
  ActionsCalculatedFields & {
    walkbackMovementDurationMinutes: number;
    walkbackDistanceMeters: number;
    walkbackAscentDescent: TotalAscentDescentObj;
    /** False while the walkback terrain profile is loading or failed. */
    walkbackAscentDescentAvailable: boolean;
  };

type TraverseCalculatedFields = CalculatedFields &
  ActionsCalculatedFields & {
    movementDurationMinutes: number;
    distanceMeters: number;
    ascentDescent: TotalAscentDescentObj;
    /** False while the traverse terrain profile is loading or failed. */
    ascentDescentAvailable: boolean;
    bearings: number[];
  };

type EvaReportSequenceItem = EvaSequenceItem & {
  name: string;
  icon?: string;
  reportItems: ReportItem[];
};

type EvaSequenceItemCalculatedData = {
  uuid: string;
  startSeconds: number;
  endSeconds: number;
  manualStartSeconds: number;
  manualEndSeconds: number;
  /** The duration of the sequence item, either calculated or manually overridden */
  resolvedDurationMins: number;
};

type EvaCalculatedFields = CalculatedFields &
  ActionsCalculatedFields & {
    totalTraverseMovementTime: number;
    totalTraverseDistanceMeters: number;
    totalTraverseAscentDescent: TotalAscentDescentObj;
    /** False while any traverse terrain profile is loading or failed. */
    totalTraverseAscentDescentAvailable: boolean;

    /** The total resolved durations, either calculated or manually overridden */
    totalResolvedEvaTime: number; // minutes. totalResolvedStationTime + totalResolvedTraverseTime
    totalResolvedStationTime: number; // minutes
    totalResolvedTraverseTime: number; // minutes

    sequenceItemsCalculatedData: EvaSequenceItemCalculatedData[];
  };

interface MustContainIsModified {
  uuid: string;
  createdAt?: string | number;
  updatedAt?: string | number;
}

type LoadingStatus = "loading" | "loaded" | "unloaded" | "error";
