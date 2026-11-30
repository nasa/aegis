/**
 * useRexPetTime — shared hook that ticks a PET (Phase Elapsed Time) value
 * for the currently running REX.
 *
 * Returns the current PET time as an "hh:mm:ss" string (or "" if no REX
 * is running). Updates every 100 ms while the REX PET clock is active.
 *
 * This hook intentionally keeps PET time as LOCAL state to avoid full-tree
 * rerenders on every tick. Each consumer (e.g. POS overlay) gets its own
 * subscription and re-renders independently.
 */

import { useEffect, useState } from "react";
import { deepEqual } from "utils/useAppSelector";
import { useMissionDocSelector } from "utils/useDocSelector";
import { calculatePetValue } from "utils/formatting";

interface RunningRexPetInfo {
  petStartStopTimestamp: string | null;
  petValueAtStartStop: string;
  petRunning: boolean;
}

/**
 * Returns the current PET time string ("+hh:mm:ss") for the REX identified by
 * `rexUuid` (running or not), or for the running REX when `rexUuid` is omitted.
 * A paused or stopped PET returns its frozen value; "" means no matching REX.
 */
export function useRexPetTime(rexUuid?: string | null): string {
  // Latest interval tick, tagged with the PET state it was computed from
  const [tickedPetTime, setTickedPetTime] = useState<{
    petInfo: RunningRexPetInfo;
    petTime: string;
  } | null>(null);

  const runningRexPetInfo = useMissionDocSelector((m): RunningRexPetInfo | null => {
    const rex = rexUuid
      ? m.rexes?.[rexUuid]
      : Object.values(m.rexes ?? {}).find((r) => r.isRunning);
    if (!rex) return null;
    return {
      petStartStopTimestamp: rex.petStartStopTimestamp,
      petValueAtStartStop: rex.petValueAtStartStop,
      petRunning: rex.isRunning && rex.petRunning,
    };
  }, deepEqual);

  useEffect(() => {
    if (!runningRexPetInfo?.petRunning) return;

    // Tick every 100ms while running
    const intervalId = setInterval(() => {
      const newPetTime = calculatePetValue({
        petStartStopTimestamp: runningRexPetInfo.petStartStopTimestamp,
        petValueAtStartStop: runningRexPetInfo.petValueAtStartStop,
      });
      setTickedPetTime((prev) =>
        prev?.petInfo === runningRexPetInfo && prev.petTime === newPetTime
          ? prev
          : { petInfo: runningRexPetInfo, petTime: newPetTime }
      );
    }, 100);

    return () => clearInterval(intervalId);
  }, [runningRexPetInfo]);

  if (!runningRexPetInfo) return "";

  // PET paused — show static value
  if (!runningRexPetInfo.petRunning) return runningRexPetInfo.petValueAtStartStop ?? "";

  // Before the first tick for this PET state, compute the value directly
  if (!tickedPetTime || !deepEqual(tickedPetTime.petInfo, runningRexPetInfo)) {
    return calculatePetValue({
      petStartStopTimestamp: runningRexPetInfo.petStartStopTimestamp,
      petValueAtStartStop: runningRexPetInfo.petValueAtStartStop,
    });
  }

  return tickedPetTime.petTime;
}
