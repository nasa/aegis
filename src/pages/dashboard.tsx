import { populateStore } from "store/processing/populateStore";
import { setAllSliceStores } from "store/crossActions";
import store from "store";
import { syncMissionTerrainProfiles } from "store/thunk/thunkTerrainProfile";
import { useEffect, useState } from "react";
import { useAppDispatch } from "utils/useAppDispatch";
import { useParams } from "react-router";

import styles from "./dashboard.module.css";
import aegisTooltipStyles from "styles/aegis-tooltip.module.css";
import { setAppUser } from "store/user";
import { Tooltip } from "react-tooltip";
import { isLoggedIn } from "http-client/login";
import { getMissionSummaryOrNull } from "http-client/mission";
import { useNavigate } from "react-router";

import DashboardHeader from "components/dashboard/header";
import DashTimeline from "components/dashboard/timeline/dashTimeline";
import { deepEqual, useAppSelector } from "utils/useAppSelector";
import { FeatureSourcesProvider } from "components/interface/map/FeatureSourcesProvider";
import { DashboardBoundsProvider } from "components/interface/map/DashboardBoundsProvider";
import { AegisMapDashboard } from "components/interface/map/AegisMapDashboard";
import { AegisMapMinimap } from "components/interface/map/AegisMapMinimap";
import { setGridCornerPoint } from "store/map";
import { setSelectedEvaUuid } from "store/eva";
import { setSelectedRexUuid } from "store/rex";
import { setSectionSelected } from "store/interface";
import { clearLoadedGrid, getGridRenderMode, loadAndReturnGrid } from "utils/mapping/grid";
import { useMissionDocSelector } from "utils/useDocSelector";
import { useRepo } from "@automerge/automerge-repo-react-hooks";
import { clientLogger } from "utils/logging/clientLogger";
import { LoadingOverlay } from "components/interface/_global-elements";
import { ArchivedMissionMessage } from "components/page/archivedMissionMessage";
import { getClientSocket, reloadCurrentPage } from "utils/clientSocketHelpers";

type RouteParams = {
  id: string;
};

const Main = (): JSX.Element => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  const automergeRepo = useRepo();
  const partialMission = useMissionDocSelector(
    (doc) => ({
      archivedAt: doc.archivedAt,
      name: doc.name,
      serverFileGrid: doc.serverFileGrid,
      planet: doc.planet,
      landerLocation: doc.landerLocation,
      projIsCustom: doc.projIsCustom,
      projProj4String: doc.projProj4String,
    }),
    deepEqual
  );
  const isVersionChecked = useAppSelector(
    // if this value exists then it has already been checked via sockets
    (state) => !!state.connection.socketStatus.lastStatusFromServer.serverVersion,
    deepEqual
  );
  const runningRex = useMissionDocSelector((mission) => {
    if (!mission?.rexes) return null;
    return Object.values(mission.rexes).find((r) => r.isRunning) ?? null;
  }, deepEqual);

  const [missionPerms, setMissionPerms] = useState(null);
  // Read from the mission catalog so an archived mission's document is never loaded, and set by
  // the server's missionArchived event while the page is open
  const [isArchived, setIsArchived] = useState(false);
  const [storeIsPopulated, setStoreIsPopulated] = useState(false);

  const params = useParams<RouteParams>();
  const slug = params.id;
  const intMissionId = parseInt(slug);

  useEffect(() => {
    if (!intMissionId) return;
    (async () => {
      // Get permissions and the catalog archive status in parallel. If the catalog cannot be
      // read, the dashboard loads normally and the document's archivedAt is checked instead.
      let missionPerms: Permission = null;
      const [response, missionSummary] = await Promise.all([
        isLoggedIn(),
        getMissionSummaryOrNull(intMissionId),
      ]);
      if (response.status !== "success") {
        navigate("/"); // Kick user out back to homepage
        return;
      }
      if (response.data.isSuperAdmin) {
        missionPerms = { missionId: intMissionId, permissions: { view: true, edit: true } };
      } else {
        missionPerms = response.data.permissionList?.find(
          (permission) => permission.missionId === intMissionId
        );
        if (!missionPerms || (!missionPerms.permissions.view && !missionPerms.permissions.edit)) {
          navigate("/");
          return;
        }
      }

      // Populate the user store
      dispatch(setAppUser({ isLoggedIn: true, user: response.data, missionPerms: missionPerms }));
      console.log("AEGIS Username:", response.data.username);
      // Log user
      clientLogger.info({
        logId: "appLogin:dashboardPage:appUserLoggedIn",
        appUsername: response.data.username,
        missionId: intMissionId,
        page: "dashboard",
      });

      // The title effect reads the document, which is not loaded for an archived mission
      if (missionSummary?.archivedAt) document.title = `${missionSummary.name} - AEGIS`;
      setIsArchived(Boolean(missionSummary?.archivedAt));
      setMissionPerms(missionPerms);
    })();
  }, [navigate, intMissionId, dispatch]);

  // Populate the store only after permission check is done AND serverVersion is available.
  // This is to ensure we have the latest app before data is retrieved
  useEffect(() => {
    if (!missionPerms || isArchived || !isVersionChecked || !automergeRepo) return;

    (async () => {
      const wholeStoreState = await populateStore({
        missionId: intMissionId,
        runAudit: false,
        automergeRepo,
      });
      dispatch(setAllSliceStores(wholeStoreState));
      syncMissionTerrainProfiles(store);

      setStoreIsPopulated(true);
    })();
  }, [automergeRepo, dispatch, intMissionId, missionPerms, isArchived, isVersionChecked]);

  const isMissionArchived = isArchived || Boolean(partialMission?.archivedAt);

  // The server sends archive events to tabs in the mission room, including a tab that rejoins
  // after an archive. Reload on archive once the document has been loaded so the browser discards
  // in-memory Automerge state; reload on unarchive when this tab is showing the archived screen.
  useEffect(() => {
    if (!intMissionId) return;
    const socket = getClientSocket();
    const handleMissionArchived = (archivedMissionId: number) => {
      if (archivedMissionId !== intMissionId) return;
      setIsArchived(true);
      if (storeIsPopulated) reloadCurrentPage();
    };
    const handleMissionUnarchived = (unarchivedMissionId: number) => {
      if (unarchivedMissionId !== intMissionId) return;
      if (isMissionArchived) reloadCurrentPage();
    };
    socket.on("missionArchived", handleMissionArchived);
    socket.on("missionUnarchived", handleMissionUnarchived);
    return () => {
      socket.off("missionArchived", handleMissionArchived);
      socket.off("missionUnarchived", handleMissionUnarchived);
    };
  }, [intMissionId, storeIsPopulated, isMissionArchived]);

  useEffect(() => {
    // update session storage information. File requests read the mission id from here
    window.sessionStorage.setItem("missionId", intMissionId.toString());
  }, [intMissionId]);

  // in it's own useEffect in case grid changes while user is on the page
  useEffect(() => {
    if (!partialMission) return;
    if (getGridRenderMode(partialMission) !== "server-file" || !partialMission.serverFileGrid) {
      clearLoadedGrid();
      dispatch(setGridCornerPoint(null));
      return;
    }

    const loadGridAsync = async () => {
      const newGrid: MissionGrid = await loadAndReturnGrid(intMissionId);
      if (newGrid?.coordinates && newGrid.coordinates.length > 0) {
        dispatch(setGridCornerPoint(newGrid.coordinates[0][0]));
      } else {
        dispatch(setGridCornerPoint(null));
      }
    };

    loadGridAsync();
  }, [dispatch, intMissionId, partialMission]);

  useEffect(() => {
    if (!partialMission?.name) return;

    document.title = `${partialMission.name} - AEGIS`;
  }, [partialMission?.name]);

  // Keep the map/pos selection in sync with the running REX.
  const runningRexUuid = runningRex?.uuid ?? null;
  const runningRexEvaUuid = runningRex?.evaUuid ?? null;
  useEffect(() => {
    if (!storeIsPopulated || !runningRexUuid) return;
    // Switch to the EVA section so traverse/pos map behaviors (gated on
    // sectionSelected === "evas") render. When the dashboard loads with a REX
    // already running, populateStore's setRunningRexView sets this; when a REX
    // starts after load, this effect is the only thing that does.
    dispatch(setSectionSelected("evas"));
    dispatch(setSelectedRexUuid(runningRexUuid));
    dispatch(setSelectedEvaUuid(runningRexEvaUuid));
  }, [dispatch, storeIsPopulated, runningRexUuid, runningRexEvaUuid]);

  // Archived missions show only the message, without the dashboard header and background
  if (missionPerms && isMissionArchived) return <ArchivedMissionMessage />;

  return (
    <>
      <div className={styles.page}>
        <Tooltip
          id="aegis-tooltip"
          className={aegisTooltipStyles.tooltip}
          clickable={true}
          delayShow={1000}
          delayHide={500}
        />
        <DashboardHeader />
        {missionPerms && storeIsPopulated ? (
          <>
            {runningRex ? (
              <div className={styles.mainContent}>
                <div className={`${styles.middlePanel} ${styles.mapBody}`}>
                  <DashboardBoundsProvider>
                    {/* Each map owns its own FeatureSourcesProvider so the
                        dashboard and minimap reconcile independent VectorSources.
                        Sharing one provider forced both maps to display the same
                        feature set (last reconcile wins). */}
                    <FeatureSourcesProvider>
                      <AegisMapDashboard />
                    </FeatureSourcesProvider>
                    <div className={styles.minimapWrapper}>
                      <FeatureSourcesProvider>
                        <AegisMapMinimap />
                      </FeatureSourcesProvider>
                    </div>
                  </DashboardBoundsProvider>
                </div>
                <div className={styles.rightPanel}>
                  <DashTimeline />
                </div>
              </div>
            ) : (
              <div className={styles.infoMessageWrapper}>
                <div className={styles.infoMessageTitle}>No EVA is currently running.</div>
                <div className={styles.infoMessageSubText}>
                  When an EVA begins, this dashboard will refresh automatically.
                </div>
                <div>
                  <img src="/images/EMSS.svg" alt="EMSS Logo" className={styles.emssLogo} />
                </div>
              </div>
            )}
          </>
        ) : (
          <LoadingOverlay message="Loading dashboard..." />
        )}
      </div>
    </>
  );
};

export default Main;
