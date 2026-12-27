import type { FunctionComponent } from "react";
import { deepEqual } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import styles from "./missionSummary.module.css";

const planetLabel = (planet: Planet): string => {
  if (planet === "moon") return "Moon";
  if (planet === "mars") return "Mars";
  return "Earth";
};

const formatCoord = (value: number | null | undefined): string => {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toFixed(4);
};

/** Compact mission identity shown on the editor's first screen. */
const MissionSummary: FunctionComponent = () => {
  const summary = useMissionDocSelector((mission) => {
    if (!mission) return null;
    const rexEvaUuids = new Set(Object.values(mission.rexes ?? {}).map((rex) => rex.evaUuid));
    const asPlannedEvas = Object.values(mission.evas ?? {}).filter(
      (eva) => !rexEvaUuids.has(eva.uuid)
    );
    const rexStationUuids = new Set(
      Object.values(mission.evas ?? {})
        .filter((eva) => rexEvaUuids.has(eva.uuid))
        .flatMap((eva) =>
          (eva.sequence ?? []).filter((item) => item.type === "station").map((item) => item.uuid)
        )
    );
    const asPlannedStations = Object.values(mission.stations ?? {}).filter(
      (station) => !rexStationUuids.has(station.uuid)
    );
    return {
      name: mission.name,
      description: mission.description,
      planet: mission.planet,
      evaNames: asPlannedEvas.map((eva) => eva.name),
      evaCount: asPlannedEvas.length,
      stationCount: asPlannedStations.length,
      poiCount: Object.keys(mission.pois ?? {}).length,
      traverseCount: Object.keys(mission.traverses ?? {}).length,
      landerLat: mission.landerLocation?.lat ?? null,
      landerLng: mission.landerLocation?.lng ?? null,
    };
  }, deepEqual);

  if (!summary) return null;

  return (
    <section className={styles.summary} aria-label="missionSummary">
      <div className={styles.identity}>
        <div className={styles.kicker}>Mission summary</div>
        <div className={styles.titleRow}>
          <h1 className={styles.name}>{summary.name}</h1>
          <span className={styles.planet}>{planetLabel(summary.planet)}</span>
        </div>
        {summary.description && <p className={styles.description}>{summary.description}</p>}
      </div>
      <dl className={styles.stats}>
        <div className={styles.stat}>
          <dt>EVAs</dt>
          <dd>{summary.evaCount}</dd>
        </div>
        <div className={styles.stat}>
          <dt>Stations</dt>
          <dd>{summary.stationCount}</dd>
        </div>
        <div className={styles.stat}>
          <dt>POIs</dt>
          <dd>{summary.poiCount}</dd>
        </div>
        <div className={styles.stat}>
          <dt>Traverses</dt>
          <dd>{summary.traverseCount}</dd>
        </div>
      </dl>
      <div className={styles.meta}>
        {summary.evaNames.length > 0 && (
          <div>
            <span className={styles.metaLabel}>EVA</span> {summary.evaNames.join(", ")}
          </div>
        )}
        <div>
          <span className={styles.metaLabel}>Lander</span> {formatCoord(summary.landerLat)},{" "}
          {formatCoord(summary.landerLng)}
        </div>
      </div>
    </section>
  );
};

export default MissionSummary;
