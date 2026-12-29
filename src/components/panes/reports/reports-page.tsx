import type { FunctionComponent } from "react";
import { refEqual, useAppSelector } from "utils/useAppSelector";
import { useAppDispatch } from "utils/useAppDispatch";
import { reportSetActiveTab } from "store/report";
import styles from "../stm-rules/stm-rules-page.module.css";
import EvaStmCoveragePage from "./eva-stm-coverage/eva-stm-coverage-page";
import EvaComparisonPage from "./eva-comparison/eva-comparison-page";
import RouteAssessment from "./route-assessment/route-assessment";
import routeStyles from "./route-assessment/route-assessment.module.css";
import PoiTraceabilityPage from "./poi-traceability/poi-traceability-page";
import MissionPrioritiesPage from "./mission-priorities/mission-priorities-page";

const TABS: { key: ReportsTab; label: string }[] = [
  { key: "coverage", label: "EVA STM Coverage" },
  { key: "comparison", label: "EVA Comparison" },
  { key: "route", label: "Route Assessment" },
  { key: "poiTrace", label: "POI Traceability" },
  { key: "missionPriorities", label: "Mission Priorities" },
];

/**
 * Top-level Reports pane. Each tab is a self-contained report. EVA STM
 * Coverage and EVA Comparison are column-family reports sharing the grid
 * components in reports/shared/; POI Traceability follows individual actions
 * through EVA adoption and execution, using the shared campaign resolution.
 */
const ReportsPage: FunctionComponent = () => {
  const activeTab = useAppSelector((state) => state.report.activeTab, refEqual);
  const dispatch = useAppDispatch();

  return (
    <div className={styles.body}>
      <div className={styles.panel}>
        <div className={`${styles.tabBar} ${routeStyles.tabs}`}>
          {TABS.map((tab) => (
            <div
              key={tab.key}
              className={tab.key === activeTab ? `${styles.tab} ${styles.tabActive}` : styles.tab}
              onClick={() => dispatch(reportSetActiveTab(tab.key))}
            >
              {tab.label}
            </div>
          ))}
        </div>
        {activeTab === "coverage" && <EvaStmCoveragePage />}
        {activeTab === "comparison" && <EvaComparisonPage />}
        {activeTab === "route" && <RouteAssessment />}
        {activeTab === "poiTrace" && <PoiTraceabilityPage />}
        {activeTab === "missionPriorities" && <MissionPrioritiesPage />}
      </div>
    </div>
  );
};

export default ReportsPage;
