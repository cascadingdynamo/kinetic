/** The files examined for Find File and Replace File must survive the picker, a drag, and Retry Save. */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import type { Asset } from "@kinetic/project";
import type { FileChoice, RelinkFiles } from "../shared/imports.js";
import { assetFiles } from "../shared/relink.js";
import type { FileIo, FileStamp } from "./atomic-file.js";
import { isInside } from "./library.js";
import { isAbsent, traceLinks } from "./way-out.js";

export interface AssetFile {
  at: string;
  stamp: FileStamp;
}

/** One containment rule for the import and every later attempt to save it. */
export function assetPlaces(root: string, dir: string, io: FileIo) {
  const trace = (path: string) =>
    traceLinks(root, path, { readlink: (p) => io.readlink(p), also: resolve(dir) });
  return {
    trace,
    /** Only the disk can say a file is missing. An unreadable file or a path leading out can't. */
    async missing(path: string): Promise<boolean> {
      try {
        const { path: at, outside } = await trace(path);
        // Links without an end give the path itself.
        if (outside) return at === resolve(root, path) && isInside(root, at);
        return !(await io.stamp(at)).plain;
      } catch (e) {
        return isAbsent(e);
      }
    },
    async file(path: string): Promise<AssetFile | null> {
      try {
        const { path: at, outside } = await trace(path);
        if (outside) return null;
        const stamp = await io.stamp(at);
        return stamp.plain ? { at, stamp } : null;
      } catch {
        return null;
      }
    },
  };
}

// Keep no list of past imports. Only main can authorize a check of these destination paths.
const key = randomBytes(32);
const sign = (value: unknown) =>
  createHmac("sha256", key).update(JSON.stringify(value)).digest("hex");
const versionOf = (files: readonly AssetFile[]) =>
  sign(files.map(({ at, stamp: s }) => [at, ...[s.dev, s.ino, s.size, s.mtimeNs].map(String)]));
const sealOf = (
  root: string,
  session: number,
  files: readonly Asset[],
  missing: boolean,
  version: string,
) => sign([root, session, missing, version, files.map(({ id, type, path }) => [id, type, path])]);

export function fileChoice(
  root: string,
  session: number,
  missing: boolean,
  files: readonly (Asset & AssetFile)[],
): FileChoice {
  const version = versionOf(files);
  return { missing, version, seal: sealOf(root, session, files, missing, version) };
}

/** Originals come from the locked project. Retry can approve a different original path.
    The mode and all the destinations must still match the same import in this open project. */
export async function stillChosen(
  dir: string,
  io: FileIo,
  { files, choice, sessionId }: RelinkFiles & { sessionId: number },
  before: unknown,
  after: unknown,
): Promise<boolean> {
  const root = await io.realpath(resolve(dir)).catch(() => null);
  if (!root) return false;
  const originals = assetFiles(before);
  const next = assetFiles(after);
  const selected: Asset[] = [];
  for (const { id } of files) {
    const asset = next.get(id);
    if (!asset) return false;
    selected.push(asset);
  }
  const { missing, version, seal } = choice;
  const right = sealOf(root, sessionId, selected, missing, version);
  if (seal.length !== right.length || !timingSafeEqual(Buffer.from(seal), Buffer.from(right)))
    return false;
  const places = assetPlaces(root, dir, io);
  const checked: AssetFile[] = [];
  for (const { id, path } of selected) {
    const old = originals.get(id);
    if (!old || (missing && !(await places.missing(old.path)))) return false;
    const current = await places.file(path);
    if (!current) return false;
    checked.push(current);
  }
  return versionOf(checked) === version;
}
