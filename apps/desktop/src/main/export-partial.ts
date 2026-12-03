/**
 * `<out>.partial`, the file an export writes before renaming it to `<out>`. A hard kill (SIGKILL,
 * Task Manager) can't be caught, so a later export to the same `<out>` removes the one left
 * behind; but only one Kinetic wrote: a file the user named `<out>.partial` is never touched.
 * Electron-free, so it is unit-testable.
 */
import { lstat, open, rm } from "node:fs/promises";

/** First line of the placeholder an export creates; the pid says which export owns it. */
export const PARTIAL_TAG = "kinetic export in progress, pid ";

/** True when `pid` is a running process (signal 0 checks without sending anything). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export type PartialState = "none" | "stale" | "running" | "foreign";

/**
 * What is at `partial` now. Ours is a plain file (not a link, one name only) that is empty (left
 * by an older Kinetic), holds our placeholder, or starts like an MP4 (`ftyp` at byte 4: the kill
 * came while the video was being written). A placeholder whose export is still running is
 * "running"; everything else is "foreign".
 */
export async function partialState(
  partial: string,
  alive: (pid: number) => boolean = pidAlive,
): Promise<PartialState> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(partial);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "none";
    throw e;
  }
  if (!st.isFile() || st.nlink !== 1) return "foreign";
  if (st.size === 0) return "stale";
  // only the start: a half-written MP4 can be gigabytes
  const fh = await open(partial, "r");
  let head: Buffer;
  try {
    const { bytesRead, buffer } = await fh.read(Buffer.alloc(64), 0, 64, 0);
    head = buffer.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  if (head.subarray(4, 8).toString("latin1") === "ftyp") return "stale";
  const text = head.toString("latin1");
  const m = new RegExp(`^${PARTIAL_TAG}(\\d+)\\n$`).exec(text);
  if (!m || st.size !== text.length) return "foreign";
  const pid = Number(m[1]);
  return pid !== process.pid && alive(pid) ? "running" : "stale";
}

/**
 * Makes `<out>.partial` for a new export: removes one a killed export left, then creates it
 * afresh (never through a link, never over a file that appeared meanwhile) holding our
 * placeholder. Throws a `cannot write` error, the CLI's wording for an export that can't start,
 * when the file is someone else's or another export to the same file is running.
 */
export async function claimPartial(
  out: string,
  alive: (pid: number) => boolean = pidAlive,
): Promise<string> {
  const partial = `${out}.partial`;
  const state = await partialState(partial, alive);
  if (state === "foreign") {
    throw new Error(
      `cannot write ${out}: ${partial} already exists and wasn't made by a Kinetic export, so it ` +
        "was left alone. Move or rename it, then export again.",
    );
  }
  if (state === "running") {
    throw new Error(
      `cannot write ${out}: another export to this file is running. Wait for it to finish, or ` +
        `export to another file. If none is running, delete ${partial}.`,
    );
  }
  if (state === "stale") await rm(partial, { force: true });
  const fh = await open(partial, "wx");
  try {
    await fh.writeFile(`${PARTIAL_TAG}${process.pid}\n`);
  } finally {
    await fh.close();
  }
  return partial;
}
