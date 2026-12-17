import { SNAPSHOT_STEPS } from "../../src/main/snapshots.js";
import { INPUT_WAIT_MS, slowWritesMs } from "./app-harness.js";

// Each restore (including Undo and Redo) checks the source and live files, takes
// and verifies a backup, then replaces the component and the project file.
const slow = Number(process.env.KINETIC_SLOW_IO || 0);
const copyMs = SNAPSHOT_STEPS * slow;
const restoreMs = 3 * copyMs + slowWritesMs(2, slow);
export const browseWait = (label: string, steps: 1 | 2 = 1) => ({
  label,
  timeoutMs: INPUT_WAIT_MS + steps * copyMs,
});
export const restoreWait = (label: string) => ({ label, timeoutMs: INPUT_WAIT_MS + restoreMs });

// Opening copy, list and preview, then one restore per confirmation, Undo or Redo.
export const snapshotExtraMs = (restores: number) => 3 * copyMs + restores * restoreMs;
