import { useAppDispatch } from "utils/useAppDispatch";
import { useAppSelector, deepEqual, refEqual } from "utils/useAppSelector";
import { useParams, useSearchParams } from "react-router";
import styles from "./mission.module.css";
import { setAppUser } from "store/user";
import { Tooltip } from "react-tooltip";
import { isLoggedIn } from "http-client/login";
import { getMissionSummaryOrNull } from "http-client/mission";
import { useNavigate } from "react-router";
import Header from "components/interface/header";
import MissionSummary from "components/interface/missionSummary";
import { NavGutter } from "components/interface/side-controls";
import { MissionDockviewLayout } from "components/interface/dockview/MissionDockviewLayout";
import { MapMenuProvider } from "components/interface/map/MapMenuProvider";
import { setAllSliceStores } from "store/crossActions";
import { getPaneTypes } from "components/interface/_paneTypes";
import { populateStore } from "store/processing/populateStore";
import store from "store";
import { syncMissionTerrainProfiles } from "store/thunk/thunkTerrainProfile";
import { thunkSelectEvaAction } from "store/thunk/crossThunk";
import { clearLoadedGrid, getGridRenderMode, loadAndReturnGrid } from "utils/mapping/grid";
import { setGridCornerPoint } from "store/map";
import { clientLogger } from "utils/logging/clientLogger";
import { useMissionDocSelector } from "utils/useDocSelector";
import { useRepo } from "@automerge/automerge-repo-react-hooks";
import { useEffect, useState } from "react";
import { LoadingOverlay } from "components/interface/_global-elements";
import { ArchivedMissionMessage } from "components/page/archivedMissionMessage";
import { getClientSocket, reloadCurrentPage } from "utils/clientSocketHelpers";
import aegisTooltipStyles from "styles/aegis-tooltip.module.css";
import type { LastEditedInfoLine } from "components/interface/_global-elements";

type RouteParams = {
  id: string;
};

const Main: React.FunctionComponent = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const automergeRepo = useRepo();
  const interfaceStateLabel = useAppSelector(
    (state) => state.interface.sectionSelectedLabel,
    refEqual
  );
  const isVersionChecked = useAppSelector(
    // if this value exists then it has already been checked via sockets
    (state) => !!state.connection.socketStatus.lastStatusFromServer.serverVersion,
    deepEqual
  );

  const [missionPerms, setMissionPerms] = useState(null);
  // Read from the mission catalog so an archived mission's document is never loaded, and set by
  // the server's missionArchived event while the page is open
  const [isArchived, setIsArchived] = useState(false);
  const [storeIsPopulated, setStoreIsPopulated] = useState(false);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [hydrationAttempt, setHydrationAttempt] = useState(0);
  const [searchParams] = useSearchParams();
  const evaRefUuid = searchParams.get("evaRefUuid");
  const actionRefUuid = searchParams.get("actionRefUuid");
  const rexUuid = searchParams.get("rexUuid"); // optional

  const params = useParams<RouteParams>();
  const slug = params.id;
  const intMissionId = parseInt(slug);
  const partialMission = useMissionDocSelector(
    (mission) => ({
      actionSystemVersion: mission.actionSystemVersion,
      archivedAt: mission.archivedAt,
      name: mission.name,
      serverFileGrid: mission.serverFileGrid,
      planet: mission.planet,
    }),
    deepEqual
  );

  const paneTypes = getPaneTypes(partialMission?.actionSystemVersion);
  const paneType: PaneType = paneTypes[interfaceStateLabel as keyof PaneTypes];

  useEffect(() => {
    if (!intMissionId) return;
    (async () => {
      // Get permissions and the catalog archive status in parallel. If the catalog cannot be
      // read, the mission loads normally and the document's archivedAt is checked instead.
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
      // log user info
      clientLogger.info({
        logId: "appLogin:missionPage:appUserLoggedIn",
        appUsername: response.data.username,
        missionId: intMissionId,
        page: "mission",
      });

      // The title effect reads the document, which is not loaded for an archived mission
      if (missionSummary?.archivedAt) document.title = `${missionSummary.name} - AEGIS`;
      setIsArchived(Boolean(missionSummary?.archivedAt));
      setMissionPerms(missionPerms);
    })();
  }, [dispatch, intMissionId, navigate]);

  // Populate the store only after permission check is done AND serverVersion is available.
  // This is to ensure we have the latest app before any audits are made or data is retrieved
  useEffect(() => {
    if (!missionPerms || isArchived || !isVersionChecked || !automergeRepo) return;

    let isCurrentHydration = true;
    (async () => {
      // Get the rest of the store data
      try {
        const wholeStoreState: WholeStoreState = await populateStore({
          missionId: intMissionId,
          runAudit: Boolean(missionPerms.permissions?.edit),
          automergeRepo,
        });
        if (!isCurrentHydration) return;
        if (!wholeStoreState) {
          throw new Error("The server did not return mission data.");
        }

        // Dispatch a single action to populate the stores across all slices using the wholeStoreState
        dispatch(setAllSliceStores(wholeStoreState));
        syncMissionTerrainProfiles(store);

        // If evaRefUuid, actionRefUuid are present in the URL, set the selected action using thunk
        if (evaRefUuid && actionRefUuid) {
          dispatch(thunkSelectEvaAction({ evaRefUuid, actionRefUuid, rexUuid }));
        }

        setHydrationError(null);
        setStoreIsPopulated(true);
      } catch (error) {
        if (isCurrentHydration) {
          clientLogger.error(
            {
              logId: "missionHydration",
              logValue: "Could not load mission data",
              missionId: intMissionId,
            },
            error instanceof Error ? error : new Error(String(error))
          );
          setHydrationError("Mission data could not be loaded. Please retry.");
        }
      }
    })();

    return () => {
      isCurrentHydration = false;
    };
  }, [
    isVersionChecked,
    automergeRepo,
    missionPerms,
    isArchived,
    dispatch,
    intMissionId,
    evaRefUuid,
    actionRefUuid,
    rexUuid,
    hydrationAttempt,
  ]);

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

  return (
    <>
      {missionPerms && isArchived ? (
        <ArchivedMissionMessage />
      ) : hydrationError && !storeIsPopulated ? (
        <div
          role="alert"
          style={{ display: "grid", justifyItems: "center", gap: "1rem", padding: "2rem" }}
        >
          <div>{hydrationError}</div>
          <button
            type="button"
            onClick={() => {
              setHydrationError(null);
              setHydrationAttempt((attempt) => attempt + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : missionPerms && partialMission && storeIsPopulated ? (
        <>
          {partialMission.archivedAt ? (
            <ArchivedMissionMessage />
          ) : (
            <div className={styles.page}>
              {/* Standard tooltip for displaying plain string content */}
              <Tooltip
                id="aegis-tooltip"
                className={aegisTooltipStyles.tooltip}
                clickable={true}
                delayShow={1000}
                delayHide={500}
              />
              {/* Tooltip instance for all LastEditedNumeric tooltips
               * This is a separate tooltip since it needs to render custom html content rather than simple text.
               */}
              <Tooltip
                id={"aegis-last-edited"}
                className={aegisTooltipStyles.tooltip}
                clickable={true}
                delayShow={1000}
                delayHide={500}
                render={({ activeAnchor }) => {
                  if (!activeAnchor) return null;
                  const updated = activeAnchor.getAttribute("data-tooltip-le-updated");
                  const created = activeAnchor.getAttribute("data-tooltip-le-created");
                  const infoRaw = activeAnchor.getAttribute("data-tooltip-le-info");
                  let info: LastEditedInfoLine[] = [];
                  if (infoRaw) {
                    try {
                      const parsed: unknown = JSON.parse(infoRaw);
                      if (Array.isArray(parsed)) info = parsed as LastEditedInfoLine[];
                    } catch (err) {
                      clientLogger.warning({
                        logId:
                          "lastEditedTooltip:missionPage:failedToParseLastEditedTooltipInfoJson",
                        message: "Failed to parse data-tooltip-le-info",
                        error: err instanceof Error ? err.message : String(err),
                      });
                    }
                  }
                  return (
                    <>
                      <div>Updated At: {updated} Z</div>
                      <div>Created At: {created} Z</div>
                      {info.map(([label, value]) => (
                        <div key={label}>
                          {label}: {value}
                        </div>
                      ))}
                    </>
                  );
                }}
              />{" "}
              <div className={styles.header}>
                <Header />
              </div>
              <MissionSummary />
              {paneType?.fullScreen ? (
                <div className={styles.body}>
                  <div className={styles.leftControl}>
                    <NavGutter selectedNavItem={interfaceStateLabel} />
                  </div>

                  <div className={styles.bodyRight}>
                    <paneType.rightPane />
                  </div>
                </div>
              ) : (
                <div className={styles.workspace}>
                  <MapMenuProvider>
                    {/* Context is shared by the map and its separate floating Dockview menu panel. */}
                    <MissionDockviewLayout />
                  </MapMenuProvider>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <LoadingOverlay message="Loading mission data..." />
      )}
    </>
  );
};

export default Main;
