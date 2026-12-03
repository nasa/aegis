import type { FunctionComponent } from "react";
import { refEqual, useAppSelector } from "utils/useAppSelector";
import { useAppDispatch } from "utils/useAppDispatch";
import { reportSetActiveTab } from "store/report";
import styles from "../stm-rules/stm-rules-page.module.css";
import EvaStmCoveragePage from "./eva-stm-coverage/eva-stm-coverage-page";
import EvaComparisonPage from "./eva-comparison/eva-comparison-page";
import PoiTraceabilityPage from "./poi-traceability/poi-traceability-page";
import MissionPrioritiesPage from "./mission-priorities/mission-priorities-page";
import AssetsReportPage from "./assets/assets-report-page";

const TABS: { key: ReportsTab; label: string }[] = [
  { key: "coverage", label: "EVA STM Coverage" },
  { key: "comparison", label: "EVA Comparison" },
  { key: "poiTrace", label: "POI Traceability" },
  { key: "missionPriorities", label: "Mission Priorities" },
  { key: "assets", label: "Assets" },
];

/**
 * Top-level Reports pane. Each tab is a self-contained report and only the active
 * one is mounted. EVA STM Coverage and EVA Comparison are column-family reports
 * sharing the grid components in reports/shared/; POI Traceability follows
 * individual actions through EVA adoption and execution, using the shared
 * campaign resolution. Assets summarizes placed assets over a static map and
 * exports a PDF.
 */
const ReportsPage: FunctionComponent = () => {
  const activeTab = useAppSelector((state) => state.report.activeTab, refEqual);
  const dispatch = useAppDispatch();

  return (
    <div className={styles.body}>
      <div className={styles.panel}>
        <div className={styles.tabBar}>
          {TABS.map((tab) => (
            <div
              key={tab.key}
              data-testid={`reports-tab-${tab.key}`}
              className={tab.key === activeTab ? `${styles.tab} ${styles.tabActive}` : styles.tab}
              onClick={() => dispatch(reportSetActiveTab(tab.key))}
            >
              {tab.label}
            </div>
          ))}
        </div>
        {activeTab === "coverage" && <EvaStmCoveragePage />}
        {activeTab === "comparison" && <EvaComparisonPage />}
        {activeTab === "poiTrace" && <PoiTraceabilityPage />}
        {activeTab === "missionPriorities" && <MissionPrioritiesPage />}
        {activeTab === "assets" && <AssetsReportPage />}
      </div>
    </div>
  );
};

export default ReportsPage;
