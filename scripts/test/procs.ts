/**
 * Processes a test started, seen through /proc (Linux), and how a test ends what it left
 * running: only a process that is still the one it saw (same command line), never whatever has
 * its pid now.
 */
import { readdirSync, readFileSync } from "node:fs";
// @ts-expect-error plain .mjs script
import { procState } from "../heavy-lock.mjs";

/** The command line of `pid`, its arguments joined by spaces ("" once it is gone). */
export function cmdline(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
  } catch {
    return "";
  }
}

/** Whether process `pid` exists and is not a zombie. Never true for 0 or less (our own group). */
export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return procState(pid) !== "Z";
}

/** The children of `pid`, from every thread of it (Linux). */
export function childrenOf(pid: number): number[] {
  return readdirSync(`/proc/${pid}/task`).flatMap((t) =>
    readFileSync(`/proc/${pid}/task/${t}/children`, "utf8").split(" ").filter(Boolean).map(Number),
  );
}

/** A process as a test saw it: its pid and its command line then. */
export type Seen = { pid: number; cmd: string };

/** `pid` as it is now, to end later with `killSeen`. */
export const see = (pid: number): Seen => ({ pid, cmd: cmdline(pid) });

/**
 * SIGKILLs `p` if it is still alive and still the process the test saw (same command line).
 * A process gone, or a pid since given to another process, is left alone.
 */
export function killSeen(p: Seen): void {
  if (!p.cmd || !alive(p.pid) || cmdline(p.pid) !== p.cmd) return;
  try {
    process.kill(p.pid, "SIGKILL");
  } catch {}
}
