/**
 * Notes each integration file that starts (vitest `setupFiles`), one line in the file named by
 * KINETIC_FILES_RAN: the runner (scripts/test-integration.mjs, runPasses) fails a run whose
 * file filters found no file in any pass, rather than passing having run nothing (#297). Without
 * the variable (a run not started by the runner) this does nothing.
 */
import { appendFileSync } from "node:fs";
import { expect } from "vitest";

const record = process.env.KINETIC_FILES_RAN;
if (record) appendFileSync(record, `${expect.getState().testPath ?? "a file"}\n`);
