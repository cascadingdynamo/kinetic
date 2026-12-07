/**
 * Vitest setup file for the windows-host project: the host looks like a Windows CI runner.
 * process.platform reads "win32", and there is no /proc/meminfo (KINETIC_TEST_MEMINFO names a
 * file that is not there), so memoryNow() falls back to os.freemem() and memoryMeasured() is
 * false. The runner switches its memory features off there by design, so a test of them that
 * reads the host instead of passing `platform`, `memory` and `measured` fails in this project,
 * on Linux too, before a Windows CI job finds it.
 */
import { join } from "node:path";
// @ts-expect-error plain .mjs script
import { memoryMeasured } from "../heavy-lock.mjs";

Object.defineProperty(process, "platform", { value: "win32", configurable: true });
process.env.KINETIC_TEST_MEMINFO = join(import.meta.dirname, "no-such-meminfo");
// the fake must hold, or this project checks nothing
if (memoryMeasured()) throw new Error("windows-host: /proc/meminfo is still read");
