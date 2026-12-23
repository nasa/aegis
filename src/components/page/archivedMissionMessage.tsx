import type { FunctionComponent } from "react";
import styles from "./archivedMissionMessage.module.css";

/** Shown instead of the mission page or dashboard when the mission is archived. */
export const ArchivedMissionMessage: FunctionComponent = () => (
  <div className={styles.archivedBody}>
    <div>
      This mission has been archived. Please contact the EMSS team if you need to access it.
    </div>
    <img src="/images/EMSS.svg" alt="EMSS Logo" className={styles.emssLogo} />
  </div>
);
