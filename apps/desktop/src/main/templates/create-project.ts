/**
 * Makes a new project folder from a template (ADR 0013). Never over anything: a target that
 * exists and isn't an empty folder is refused before any write. The files are made in a hidden
 * sibling, `.<name>.creating-<random>`, and renamed into place, so a crash or a failure never
 * leaves a half project under the chosen name; a failure removes what it made, file by file,
 * never a whole tree. Every step goes through the `FileIo` seam. Creating a project is not an
 * edit: no operation, no history.
 */
import { isAbsolute, join } from "node:path";
import {
  type CreateResult,
  getTemplate,
  isValidSize,
  type NewProjectRequest,
  projectNameProblem,
} from "../../shared/templates/index.js";
import { type FileIo, renameWithRetry, syncFolder } from "../atomic-file.js";
import { BUILD_MARKER, buildFolderName, randomPart } from "./build-folder.js";
import type { CreatesInFlight } from "./creates-in-flight.js";
import { makeGenerated } from "./make-generated.js";
import { type Made, makeResource } from "./make-resource.js";
import { resourceFolder } from "./resource-dir.js";
import { sweepStaleBuilds } from "./stale-builds.js";

export interface CreateOptions {
  io: FileIo;
  /** `resourceRoot(...)`: where `resource` templates are read from. */
  resourceRoot: string;
  /** Whether `resourceRoot` is the packaged app's resources (else the repo, `DEV_RESOURCE_PATHS`). */
  packaged: boolean;
  /** The build folder's random part (a test fixes it). */
  random?: () => string;
  /** The clock for the stale sweep (a test fixes it). */
  now?: () => number;
  /** Where the stale sweep says what it could not remove or chose to keep. */
  log?: (message: string) => void;
  /** Tells the app's ending which build folder this create works in (creates-in-flight.ts). */
  inFlight?: CreatesInFlight;
}

export type { CreateResult, NewProjectRequest };

/** The random part of a build folder's name: 12 lower-case hex digits. */
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException)?.code;

/** Whether the folder `path` holds nothing (reads only its first entry, so a big one is quick). */
export async function isEmptyFolder(path: string, io: FileIo): Promise<boolean> {
  return (await io.firstEntry(path)) === undefined;
}

/**
 * The names in `parent` (files and folders) a new project can't use, to pick a free name; empty
 * when it doesn't exist. An empty folder is not in it: `createProject` uses one.
 */
export async function takenNames(parent: string, io: FileIo): Promise<Set<string>> {
  let names: string[];
  try {
    names = await io.readdir(parent);
  } catch (e) {
    if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") return new Set();
    throw e;
  }
  const taken = new Set<string>();
  for (const name of names) {
    try {
      const path = join(parent, name);
      if ((await io.lstat(path)).isDirectory() && (await isEmptyFolder(path, io))) continue;
    } catch {
      // unreadable: treated as taken
    }
    taken.add(name);
  }
  return taken;
}

export async function createProject(
  req: NewProjectRequest,
  o: CreateOptions,
): Promise<CreateResult> {
  const { io } = o;
  const refuse = (
    reason: Exclude<Extract<CreateResult, { ok: false }>["reason"], "openFailed">,
    message: string,
  ) => ({ ok: false, reason, message }) as const;

  // the request, before any disk step
  // (the page's call is checked first by `readNewProjectRequest`; this is the second line)
  if (typeof req.name !== "string") return refuse("badName", "The name isn't text");
  const problem = projectNameProblem(req.name);
  if (problem !== null) return refuse("badName", `The name "${req.name}" is refused (${problem})`);
  if (!isValidSize(req.width) || !isValidSize(req.height)) {
    return refuse("badSize", `The size ${req.width} × ${req.height} is refused`);
  }
  const def = typeof req.templateId === "string" ? getTemplate(req.templateId) : undefined;
  if (def === undefined) return refuse("noTemplate", `No template ${req.templateId}`);
  if (typeof req.parent !== "string") return refuse("io", "The folder isn't text");
  if (!isAbsolute(req.parent)) return refuse("io", `The folder ${req.parent} isn't a full path`);
  if (o.inFlight?.isClosed()) return refuse("io", "The app is ending");
  const size = { width: req.width, height: req.height };
  const target = join(req.parent, req.name);

  try {
    await io.mkdir(req.parent, true);
  } catch (e) {
    return refuse("io", errorText(e));
  }

  // leftovers of earlier crashed creates, only now that the request and its parent are good
  await sweepStaleBuilds(req.parent, io, (o.now ?? Date.now)(), o.log ?? (() => {}));

  // never over anything: only a missing target or an empty folder is used
  let emptyTarget = false;
  try {
    const st = await io.lstat(target);
    if (!st.isDirectory() || !(await isEmptyFolder(target, io))) {
      return refuse("taken", `${target} already exists`);
    }
    emptyTarget = true;
  } catch (e) {
    if (codeOf(e) !== "ENOENT") return refuse("io", errorText(e));
  }

  const random = o.random ?? randomPart;
  const build = join(req.parent, buildFolderName(req.name, random()));
  const made: Made = [];
  let targetRemoved = false;
  // the last look at the ending before this create starts: no await since, so it can't begin
  // after the ending has settled
  const running = o.inFlight?.begin() ?? null;
  if (o.inFlight && !running) {
    o.log?.("A new project was not started: the app is ending");
    return refuse("io", "The app is ending");
  }
  running?.building(build);
  try {
    await io.mkdir(build, false);
    made.push({ kind: "dir", path: build });
    // first of all: the sweep removes a build folder only when this is in it
    const marker = join(build, BUILD_MARKER);
    await io.writeFile(marker, "");
    made.push({ kind: "file", path: marker });
    if (def.source.kind === "generated") {
      await makeGenerated(build, size, io, made);
    } else {
      const from = resourceFolder(o.resourceRoot, def.source.path, o.packaged);
      await makeResource(from, build, size, io, made);
    }
    // from here the ending waits for this create (and never abandons it halfway)
    if (running && !running.startFinishing()) throw new Error("The app is ending");
    await io.rm(marker); // the finished project never holds it
    // only an empty folder can be removed: one that gained a file since the check stays
    if (emptyTarget) {
      await io.rmdir(target);
      targetRemoved = true;
    }
    await renameWithRetry(io, build, target);
  } catch (e) {
    await removeMade(made, io);
    // the user's empty folder comes back as it was
    if (targetRemoved) await io.mkdir(target, false).catch(() => {});
    return refuse("io", errorText(e));
  } finally {
    running?.finish();
  }
  await syncFolder(req.parent);
  return { ok: true, dir: target };
}

/** Removes what a failed create made, deepest first: files with `rm`, folders with `rmdir` (so a
    folder that holds anything it didn't make stays). Best effort: a step that fails is skipped. */
async function removeMade(made: Made, io: FileIo): Promise<void> {
  for (const m of [...made].reverse()) {
    await (m.kind === "file" ? io.rm(m.path) : io.rmdir(m.path)).catch(() => {});
  }
}
