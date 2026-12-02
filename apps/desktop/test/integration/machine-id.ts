/**
 * This machine, as a one-way hash (of /etc/machine-id, or the host name where there is none),
 * salted per use: it tells "these references were made here" without putting anything
 * identifying in git. Used by the kit snapshots and the golden frames (their machine.txt).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";

export function machineId(salt: string): string {
  let raw = "";
  try {
    raw = readFileSync("/etc/machine-id", "utf8").trim();
  } catch {}
  return createHash("sha256")
    .update(`${salt}:${raw || hostname()}`)
    .digest("hex")
    .slice(0, 16);
}
