import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, readlink, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { quoted, say } from "@kinetic/engine";
import { type Problem, parseProjectText } from "@kinetic/project";
import { asarRefusal } from "../shared/asar-name.js";
import { ProjectError } from "../shared/project-error.js";
import { en } from "../shared/strings/index.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { PLAIN_READ_FLAGS } from "./bounded-file.js";
import { bundleComponents } from "./bundle-components.js";
import { diskOf, gave, inTurn, lookInTurn, noteDisk } from "./disk-turns.js";
import { PIECE } from "./header-reader.js";
import { kindOf } from "./local-folder.js";
import { type MediaFacts, mediaFacts } from "./media-header.js";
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
  /** The sounds whose disk gave nothing within `LoadOptions.limit`: they have no file above. */
  silentSounds?: Set<string>;
  /** Metadata of the assets accepted by this load, if requested and the load reached that step. */
  assetStamp?: { hash: string; incomplete: boolean };
  /** For a later header read. A missing file or an ambiguous id has no usable token. */
  assetTokens?: Map<string, string | null>;
  problems: Problem[];
}

interface Asset {
  index: number;
  id: string;
  path: string;
}

const versionOf = ({ dev, ino, size, mtimeNs, ctimeNs }: BigIntStats) =>
  [dev, ino, size, mtimeNs, ctimeNs].map(String);

/** One version of a file: also changes when it is replaced or touched. */
export const identity = (file: string, s: BigIntStats) =>
  createHash("sha256")
    .update(JSON.stringify([file, ...versionOf(s)]))
    .digest("hex");

export function assetEntries(json: unknown): Asset[] {
  const assets = (json as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return [];
  const out: Asset[] = [];
  assets.forEach((a: unknown, index) => {
    const o = a as { id?: unknown; path?: unknown } | null;
    if (typeof o?.id === "string" && typeof o.path === "string") {
      out.push({ index, id: o.id, path: o.path });
    }
  });
  return out;
}

/** Why the file of an asset can't be read, from the system's error code. */
export function unreadableAsset(a: Asset, code: string | undefined): Problem {
  const reason = code === "EACCES" || code === "EPERM" ? "permission denied" : "file unavailable";
  return {
    severity: "error",
    code: "unreadable-asset-file",
    message: say`Kinetic can't read ${quoted(a.path)}: ${reason} (asset ${quoted(a.id)})`,
    path: ["assets", a.index, "path"],
    asset: a.id,
  };
}

/** Builds a project's components (esbuild: `bundleComponents`). */
export type BundleComponents = typeof bundleComponents;

/** What a read of the folder may be given: its file steps, the bundler, and project.json's bytes
    when the caller has read them already (null, or why: they couldn't be read). */
export interface LoadOptions {
  io?: Partial<FileIo>;
  bundle?: BundleComponents;
  bytes?: Buffer | ProjectError | null;
  /** Compare assets without opening them. "media" also keeps their versions for selected reads. */
  trackAssets?: boolean | "media";
  /** For an export: the milliseconds after which a disk that gives nothing is waited for no more when
      assets are looked at. Its sounds are then `silentSounds`, its other assets problems. */
  limit?: number;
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
  // shortcut: a folder that no look has told of is taken to be on the project's disk. If it is a mount
  // that doesn't answer, this load keeps that disk's turn, so sounds and loads of other projects there
  // wait too, until it answers. A guess of its own for each such folder would make loads slow.
  const usual =
    assets.length > 0
      ? await stat(root, { bigint: true }).then(
          (s) => String(s.dev),
          () => root,
        )
      : root;
  const links = { readlink: readlinkOnce(), also: root };
  const stamp = o.trackAssets ? createHash("sha256") : undefined;
  const tokens = o.trackAssets === "media" ? new Map<string, string | null>() : undefined;
  const place = (a: Asset) => resolve(root, a.path);
  /** A problem, or the file and what tells whether it is another one than before. */
  const look = async (
    a: Asset,
  ): Promise<Problem | { abs: string; version: unknown[]; token: string | null }> => {
    const abs = place(a);
    const rel = relative(root, abs);
    const refused = isAbsolute(a.path) || rel === "" || rel.startsWith("..") || rel.startsWith(sep);
    // before anything looks at the file itself; links that never end are a missing file
    let out: string | null = null;
    try {
      if (!refused) out = await wayOut(realRoot, rel, links);
    } catch (e) {
      if (e instanceof LinkReadError) {
        return unreadableAsset(a, (e.cause as NodeJS.ErrnoException).code);
      }
      if (!(e instanceof AsarPathError)) throw e;
      return {
        severity: "error",
        code: "schema",
        message: say`${e.why} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
        asset: a.id,
      };
    }
    const endless = out === resolve(realRoot, rel);
    if (refused || (out !== null && !endless)) {
      return {
        severity: "error",
        code: "schema",
        message: say`asset path must stay inside the project folder: ${quoted(a.path)} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
        asset: a.id,
      };
    }
    let realRel: string | undefined;
    let file: BigIntStats | undefined;
    try {
      if (!endless) file = await stat(abs, { bigint: true });
      if (file) noteDisk(abs, String(file.dev));
      if (file?.isFile()) realRel = relative(realRoot, await realpath(abs));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "ELOOP") {
        return unreadableAsset(a, code);
      }
    }
    if (realRel === undefined || !file) {
      return {
        severity: "error",
        code: "missing-asset-file",
        message: say`Asset ${quoted(a.id)} file not found: ${quoted(a.path)}`,
        path: ["assets", a.index, "path"],
        asset: a.id,
      };
    }
    if (realRel.startsWith("..") || isAbsolute(realRel)) {
      return {
        severity: "error",
        code: "schema",
        message: say`asset path must stay inside the project folder: ${quoted(a.path)} (asset ${quoted(a.id)})`,
        path: ["assets", a.index, "path"],
        asset: a.id,
      };
    }
    // Use the stat already needed for this file. No second path lookup or media read.
    const version = [a.id, a.path, realRel, ...versionOf(file)];
    return { abs, version, token: tokens ? identity(abs, file) : null };
  };
  const seen = new Map<Asset, Awaited<ReturnType<typeof look>>>();
  // sounds are read from the same disk, and one that is gone may keep only one thread (and the turn of
  // the project's own disk, if it was never seen: see `usual`)
  await lookInTurn(
    assets,
    (a) => diskOf(place(a), usual),
    false,
    async (a) => void seen.set(a, await look(a)),
    o.limit,
  );
  const declared = (parsed.json as { assets?: { type?: unknown }[] } | null)?.assets;
  for (const a of assets) {
    const found = seen.get(a);
    tokens?.set(a.id, found && "token" in found && !tokens.has(a.id) ? found.token : null);
    if (!found) {
      // its disk was given up
      if (declared?.[a.index]?.type !== "audio")
        loaded.problems.push(unreadableAsset(a, undefined));
      else loaded.silentSounds = new Set(loaded.silentSounds).add(a.id);
      continue;
    }
    if ("severity" in found) {
      loaded.problems.push(found);
      continue;
    }
    loaded.assetFiles.set(a.id, found.abs);
    stamp?.update(JSON.stringify(found.version));
  }
  if (tokens) loaded.assetTokens = tokens;
  if (stamp)
    loaded.assetStamp = {
      hash: stamp.digest("hex"),
      incomplete: loaded.assetFiles.size !== assets.length,
    };
  return loaded;
}

/** How a file is read: at most `most` bytes in one go, and `gave` is told after each disk step. */
export interface AssetReading {
  most: number;
  gave: () => void;
  signal?: AbortSignal;
}

/** Recheck the links and open only the target inside the project. Call `size` before and after
    reading: null means the open file isn't the version the project saw. */
export async function openProjectAsset(
  root: string,
  file: string,
  token: string,
  how: AssetReading,
) {
  const { signal } = how;
  signal?.throwIfAborted();
  const real = await realpath(root);
  how.gave();
  signal?.throwIfAborted();
  const place = await traceLinks(real, file, {
    also: resolve(root),
    readlink: (path) => {
      signal?.throwIfAborted();
      return readlink(path);
    },
  });
  how.gave();
  signal?.throwIfAborted();
  if (place.outside) return null;
  const handle = await open(place.path, PLAIN_READ_FLAGS);
  how.gave();
  return {
    async size() {
      signal?.throwIfAborted();
      const s = await handle.stat({ bigint: true });
      how.gave();
      signal?.throwIfAborted();
      return s.isFile() && identity(file, s) === token ? Number(s.size) : null;
    },
    async read(into: Uint8Array, position: number) {
      let n = 0;
      while (n < into.length) {
        signal?.throwIfAborted();
        const length = Math.min(into.length - n, how.most);
        const { bytesRead } = await handle.read(into, n, length, position + n);
        how.gave();
        if (!bytesRead) break;
        n += bytesRead;
      }
      return n;
    },
    close: () => handle.close(),
  };
}

/** The file accepted for this asset at load time, if it still has the same identity and version. */
export async function readAssetMedia(
  loaded: LoadedProject,
  id: string,
  signal: AbortSignal,
): Promise<MediaFacts | null> {
  const file = loaded.assetFiles.get(id);
  const token = loaded.assetTokens?.get(id);
  if (!file || !token) return null;
  const disk = diskOf(file, loaded.dir);
  return inTurn(disk, true, async () => {
    const source = await openProjectAsset(loaded.dir, file, token, {
      most: PIECE,
      gave: () => gave(disk),
      signal,
    });
    if (!source) return null;
    try {
      const size = await source.size();
      if (size === null) return null;
      const facts = await mediaFacts(source, size, signal);
      return "kind" in facts && (await source.size()) !== null ? facts : null;
    } finally {
      await source.close();
    }
  }).catch(() => {
    signal.throwIfAborted();
    return null;
  });
}
