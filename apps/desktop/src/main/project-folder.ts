import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { quoted, say } from "@kinetic/engine";
import { type Problem, parseProjectText } from "@kinetic/project";
import { asarRefusal } from "../shared/asar-name.js";
import { ProjectError } from "../shared/project-error.js";
import { en } from "../shared/strings/index.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { bundleComponents } from "./bundle-components.js";
import { diskOf, inTurn, noteDisk } from "./disk-turns.js";
import { kindOf } from "./local-folder.js";
import { newerProjectHeader, upgradeForReading } from "./project-upgrade.js";
import {
  AsarPathError,
  LinkReadError,
  readlinkOnce,
  refuseAsarFile,
  traceLinks,
  wayOut,
} from "./way-out.js";

export interface LoadedProject {
  dir: string;
  projectFile: string;
  /** project.json's bytes as read; null when it couldn't be read. */
  bytes: Buffer | null;
  /** For a newer format, only its schemaVersion. The original bytes stay above. */
  json: unknown | null;
  componentCode: string | null;
  /** Entry files from this very build, including when the project changed since. */
  componentFiles: string[];
  /** asset id -> absolute path */
  assetFiles: Map<string, string>;
  /** Metadata of the assets accepted by this load, if requested and the load reached that step. */
  assetStamp?: { hash: string; incomplete: boolean };
  problems: Problem[];
}

export function assetEntries(json: unknown): { index: number; id: string; path: string }[] {
  const assets = (json as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return [];
  const out: { index: number; id: string; path: string }[] = [];
  assets.forEach((a: unknown, index) => {
    const o = a as { id?: unknown; path?: unknown } | null;
    if (typeof o?.id === "string" && typeof o.path === "string") {
      out.push({ index, id: o.id, path: o.path });
    }
  });
  return out;
}

/** Builds a project's components (esbuild: `bundleComponents`). */
export type BundleComponents = typeof bundleComponents;

/** What a read of the folder may be given: its file steps, the bundler, and project.json's bytes
    when the caller has read them already (null, or why: they couldn't be read). */
export interface LoadOptions {
  io?: Partial<FileIo>;
  bundle?: BundleComponents;
  bytes?: Buffer | ProjectError | null;
  /** Compare assets across reads without opening the media. */
  trackAssets?: boolean;
}

const OUTSIDE = say`project.json must point to a file inside the project folder`;

/** For project.json only. The lock lookup and each read attempt check their own path. */
export function projectFileReader(dir: string, io: FileIo): FileIo {
  const named = join(dir, "project.json");
  async function checked(file: string) {
    try {
      return await place(file);
    } catch (e) {
      throw e instanceof AsarPathError ? new ProjectError(e.why, "asar", e.item) : e;
    }
  }
  async function place(file: string) {
    refuseAsarFile(dir);
    if (file === named && !(await io.lstat(file)).isSymbolicLink()) return file;
    const root = await io.realpath(dir);
    const target = await traceLinks(root, resolve(file), {
      also: resolve(dir),
      readlink: io.readlink,
    }).catch((e) => {
      // Keep the existing disk error handling and busy-file retries.
      throw e instanceof LinkReadError ? e.cause : e;
    });
    if (target.outside) throw new ProjectError(OUTSIDE, "unreadable");
    return target.path;
  }
  return {
    ...io,
    async realpath(file) {
      return io.realpath(await checked(file));
    },
    // Use a plain file handle even on the initial, uncapped read.
    async readFile(file, limit = Number.POSITIVE_INFINITY) {
      return io.readFile(await checked(file), limit);
    },
  };
}

/** Reads a project folder. Read-only: never writes anything under `dir` (an older project.json
    is upgraded in memory only). */
export async function loadProjectFolder(dir: string, o: LoadOptions = {}): Promise<LoadedProject> {
  const io = ioOf(o.io);
  const projectFile = join(dir, "project.json");
  const loaded: LoadedProject = {
    dir,
    projectFile,
    bytes: null,
    json: null,
    componentCode: null,
    componentFiles: [],
    assetFiles: new Map(),
    problems: [],
  };

  let bytes: Buffer | null;
  let problem = say`${en["project.write.unreadable.what"].text}`;
  let asarItem: string | undefined;
  try {
    if (o.bytes instanceof ProjectError) throw o.bytes;
    bytes =
      o.bytes !== undefined ? o.bytes : await projectFileReader(dir, io).readFile(projectFile);
  } catch (error) {
    if (error instanceof ProjectError) {
      asarItem = error.item;
      problem = asarItem === undefined ? OUTSIDE : asarRefusal(asarItem);
    }
    bytes = null;
  }
  if (bytes === null) {
    // Even a failed read supplied by a caller must not follow the link to diagnose it.
    // A refused name isn't looked up at all: below a file, Windows says "missing".
    const missing =
      asarItem === undefined && (await kindOf(io, projectFile).catch(() => null)) === "missing";
    loaded.problems.push({
      severity: "error",
      code: "schema",
      message: missing ? say`project.json not found` : problem,
      path: [],
      file: "project.json",
    });
    return loaded;
  }
  loaded.bytes = bytes;
  const text = bytes.toString("utf8");

  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed) {
    loaded.problems.push(parsed.problem);
    return loaded;
  }
  // The page also gets preferences and audio sources from this read. Stop before
  // interpreting any of those fields, resolving assets or building component code.
  // Empty code lets validation report the version and the editor show its notice.
  const header = newerProjectHeader(parsed.json);
  if (header) return { ...loaded, json: header, componentCode: "" };

  // an older file is upgraded in memory, with ids that stay the same until the upgrade is
  // written on the first change (project-upgrade.ts); the file is not touched
  const upgraded = upgradeForReading(parsed.json);
  loaded.json = upgraded.json;
  for (const pr of upgraded.problems) loaded.problems.push({ ...pr, file: "project.json" });

  const bundle = await (o.bundle ?? bundleComponents)(dir);
  loaded.componentCode = bundle.code;
  loaded.componentFiles = bundle.files;
  loaded.problems.push(...bundle.problems);

  const root = resolve(dir);
  const assets = assetEntries(parsed.json);
  const realRoot = assets.length > 0 ? await realpath(root).catch(() => root) : root;
  const links = { readlink: readlinkOnce(), also: root };
  const stamp = o.trackAssets ? createHash("sha256") : undefined;
  for (const a of assets) {
    const abs = resolve(root, a.path);
    const rel = relative(root, abs);
    const refused = isAbsolute(a.path) || rel === "" || rel.startsWith("..") || rel.startsWith(sep);
    const unreadable = (code: string | undefined) => {
      const reason =
        code === "EACCES" || code === "EPERM" ? "permission denied" : "file unavailable";
      loaded.problems.push({
        severity: "error",
        code: "unreadable-asset-file",
        message: say`Kinetic can't read ${quoted(a.path)}: ${reason} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
      });
    };
    // sounds are read from the same disk, and one that is gone may keep only one thread
    const turn = <T>(look: () => Promise<T>) => inTurn(diskOf(abs, root), false, look);
    // before anything looks at the file itself; links that never end are a missing file
    let out: string | null = null;
    try {
      if (!refused) out = await turn(() => wayOut(realRoot, rel, links));
    } catch (e) {
      if (e instanceof LinkReadError) {
        unreadable((e.cause as NodeJS.ErrnoException).code);
        continue;
      }
      if (!(e instanceof AsarPathError)) throw e;
      loaded.problems.push({
        severity: "error",
        code: "schema",
        message: say`${e.why} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    const endless = out === resolve(realRoot, rel);
    if (refused || (out !== null && !endless)) {
      loaded.problems.push({
        severity: "error",
        code: "schema",
        message: say`asset path must stay inside the project folder: ${quoted(a.path)} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    let realRel: string | undefined;
    let file: BigIntStats | undefined;
    try {
      if (!endless) file = await turn(() => stat(abs, { bigint: true }));
      if (file) noteDisk(abs, String(file.dev));
      if (file?.isFile()) realRel = relative(realRoot, await turn(() => realpath(abs)));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "ELOOP") {
        unreadable(code);
        continue;
      }
    }
    if (realRel === undefined || !file) {
      loaded.problems.push({
        severity: "error",
        code: "missing-asset-file",
        message: say`Asset ${quoted(a.id)} file not found: ${quoted(a.path)}`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    if (realRel.startsWith("..") || isAbsolute(realRel)) {
      loaded.problems.push({
        severity: "error",
        code: "schema",
        message: say`asset path must stay inside the project folder: ${quoted(a.path)} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    loaded.assetFiles.set(a.id, abs);
    // Use the stat already needed for this file. No second path lookup or media read.
    stamp?.update(
      JSON.stringify([
        a.id,
        a.path,
        realRel,
        String(file.dev),
        String(file.ino),
        String(file.size),
        String(file.mtimeNs),
        String(file.ctimeNs),
      ]),
    );
  }
  if (stamp)
    loaded.assetStamp = {
      hash: stamp.digest("hex"),
      incomplete: loaded.assetFiles.size !== assets.length,
    };
  return loaded;
}
