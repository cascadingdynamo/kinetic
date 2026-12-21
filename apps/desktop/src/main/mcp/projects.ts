/**
 * What the MCP server reaches: the project folders in its command and nothing else, links
 * followed. Every path an agent gives goes through `resolveProject` or `confine`. Also the name a
 * client gets in History, and the block that sets a client up (`kinetic mcp --config`).
 */

import { access, constants, lstat, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { named, type Sentence, say } from "@kinetic/engine";
import { isRefusal } from "@kinetic/project";
import type { AccessRefusal } from "../../shared/agent-access.js";
import { agentBy } from "../../shared/change-by.js";
import { CodedError } from "../../shared/coded-error.js";
import { userDataFromEnv } from "../launch-args.js";
import { isInside } from "../library.js";
import { AsarPathError, LinkReadError, refuseAsarFile, wayOut } from "../way-out.js";
import { quote, quotePath } from "./quote.js";

/** A seam for tests: Windows paths on any computer. */
interface Paths {
  path: typeof path.posix;
  realpath: (p: string) => Promise<string>;
}
const REAL: Paths = { path, realpath };

/** The command's folders with links followed, each once. Throws for one that can't be used. */
export async function resolveProjects(folders: readonly string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const folder of folders) {
    const real = await realpath(folder).catch(() => undefined);
    if (real === undefined || !(await stat(real)).isDirectory())
      throw new Error(`there is no folder ${folder}`);
    refuseAsarFile(real);
    out.add(real);
  }
  return [...out];
}

/** Whether `p` is on `root`'s drive or share. Asked before the disk is: only looking at a network
    path already sends the user's Windows login to the computer it names. */
const sameDrive = (root: string, p: string, o: Paths) => {
  const drive = (q: string) => o.path.parse(o.path.resolve(q)).root.toLowerCase();
  return drive(root) === drive(p);
};

const leadsTo = (p: string, o: Paths) => o.realpath(p).catch(() => undefined);

/** The reachable project `given` names (a full path), or the only one there is. `allowed`: as
    `resolveProjects` gave them; one whose folder leads elsewhere since is refused. */
export async function resolveProject(
  allowed: readonly string[],
  given?: string,
  o: Paths = REAL,
): Promise<string | AccessRefusal> {
  let project = allowed.length === 1 ? allowed[0] : undefined;
  if (given === undefined) {
    if (project === undefined)
      return {
        code: "project.needed",
        message: say`This server reaches ${allowed.length} projects: say which one.`,
        field: "project",
        accepted: [...allowed],
        fix: say`Give \`project\`: one of the folders listed.`,
      };
  } else {
    project = allowed.find((a) => a === given);
    if (
      project === undefined &&
      o.path.isAbsolute(given) &&
      allowed.some((a) => sameDrive(a, given, o))
    ) {
      const real = await leadsTo(given, o);
      project = allowed.find((a) => a === real);
    }
    // the same answer for a folder that isn't there: the server tells nothing about other folders
    if (project === undefined)
      return {
        code: "project.notReachable",
        message: say`That is not a project this server reaches: only the user adds one.`,
        field: "project",
        accepted: [...allowed],
        fix: say`Give \`project\` as one of the folders listed, in full. For another one, ask the user.`,
      };
  }
  if ((await leadsTo(project, o)) !== project)
    return {
      code: "project.gone",
      message: say`The project folder ${quotePath(project)} is gone, or leads to another place since the server started.`,
      fix: say`Ask the user to put the folder back, or to start the server again with the right one.`,
    };
  // the command line follows these links; what an agent does stays in the folder the user named
  for (const name of ["project.json", ".kinetic"] as const) {
    const out = await wayOut(project, name, { path: o.path }).catch(asarRefused("project"));
    if (isRefusal(out))
      return {
        code: "project.linksOut",
        message: out.message,
        fix: say`Tell the user: ${name} leads there.`,
      };
    if (out !== null || typeof (await confine(project, name, "project", o)) !== "string")
      return {
        code: "project.linksOut",
        message: say`${name} in ${quotePath(project)} is a link that doesn't lead to a place inside the project folder.`,
        fix: say`Tell the user: these tools work only on a project whose own files are in its folder.`,
      };
  }
  return project;
}

/** For the command line: whether `file` lies outside the project folder `dir`, links followed, so
    it looks at what is outside (`wayOut` doesn't). Not when there is no such
    folder: nothing can come from it. */
export async function isOutside(dir: string, file: string): Promise<boolean> {
  const root = await leadsTo(dir, REAL);
  const inside = root === undefined ? "" : await confine(root, file, "");
  return typeof inside !== "string" && inside.code === "path.outside";
}

export const outsideRefusal = (given: string, field: string): AccessRefusal => ({
  code: "path.outside",
  message: say`${quote(given, 200)} is not inside the project folder, or a link on the way doesn't lead to a place inside it.`,
  field,
  fix: say`Give \`${named(field)}\` as a path inside the project folder, such as "exports/draft.mp4".`,
});

/** For a `catch`: the refusal of a path through a name that Electron takes for an archive, or
    through something the disk can't tell to be a link or not. */
export const asarRefused =
  (field: string) =>
  (e: unknown): AccessRefusal => {
    if (e instanceof LinkReadError)
      return {
        code: "path.unusable",
        message: e.why,
        field,
        fix: say`Give \`${named(field)}\` as another path, or tell the user.`,
      };
    if (!(e instanceof AsarPathError)) throw e;
    return {
      code: "path.unusable",
      message: e.why,
      field,
      fix: say`Give \`${named(field)}\` as a path without that name, or tell the user to rename it.`,
    };
  };

/**
 * The real path of `given` (from `root`, or in full) when it lies inside `root`, a folder from
 * `resolveProject`; else a refusal naming the argument `field`. What isn't there yet is fine: the
 * path goes on from the nearest folder that is.
 */
export async function confine(
  root: string,
  given: string,
  field: string,
  o: Paths = REAL,
): Promise<string | AccessRefusal> {
  const refusal = outsideRefusal(given, field);
  const unusable = (why: Sentence): AccessRefusal => ({
    code: "path.unusable",
    message: say`${quote(given, 200)} can't be used: ${why}.`,
    field,
    fix: say`Give \`${named(field)}\` as another path inside the project folder, such as "exports/draft.mp4".`,
  });
  let why: Sentence | undefined;
  const full = o.path.resolve(root, given);
  if (given.includes("\0") || !sameDrive(root, full, o)) return refusal;
  if ((await leadsTo(root, o)) !== root) return refusal;
  const out = await wayOut(root, given, { path: o.path }).catch(asarRefused(field));
  if (isRefusal(out)) return out;
  let there = full;
  for (;;) {
    let real: string;
    try {
      real = await o.realpath(there);
    } catch (e) {
      const up = o.path.dirname(there);
      if (up === there) return refusal;
      const found = await lstat(there).catch(() => null);
      if (found) {
        // a link to nothing or to itself; anything else was made just now (the first edit makes
        // `.kinetic`), so it is looked up once more
        const now = found.isSymbolicLink() ? undefined : await leadsTo(there, o);
        if (now === undefined) return refusal;
        real = now;
      } else {
        const { code } = e as NodeJS.ErrnoException;
        // Windows gives ENOENT for such a name; 255 is the most on every system
        if (code === "ENAMETOOLONG" || o.path.basename(there).length > 255)
          why = say`a name in it is too long`;
        else if (code !== "ENOENT" && code !== "ENOTDIR")
          why = say`the system says ${named(code ?? "")}`;
        there = up;
        continue;
      }
    }
    const whole = o.path.join(real, o.path.relative(there, full));
    // first of all: nothing is told about what is outside
    if (!isInside(root, whole, o.path)) return refusal;
    if (there !== full && (await stat(real).catch(() => null))?.isDirectory() === false)
      return unusable(say`${quotePath(o.path.relative(root, real))} is a file, not a folder`);
    return why ? unusable(why) : whole;
  }
}

/** Who the client is in History: its own name, made to fit an agent's. A label, never a
    permission: a client can call itself anything. */
export function agentOfClient(name?: unknown): `agent:${string}` {
  const fits = (typeof name === "string" ? name.slice(0, 200) : "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9 _.:@+-]+/g, "-")
    .replace(/^[ -]+/, "")
    .slice(0, 64)
    .replace(/[ -]+$/, "");
  return agentBy(fits) ?? "agent:mcp";
}

/** This install, as the setup block names it. */
export interface Install {
  platform: NodeJS.Platform;
  execPath: string;
  /** The main script, in a development run only. */
  script?: string;
  /** The go-between (mcp-bridge.cjs). */
  bridge: string;
  env: Readonly<Record<string, string | undefined>>;
}

/** Variables a client doesn't pass on by itself and Kinetic needs: the profile folder, whose
    settings say what agents may do, and on Linux also the screen. */
const PASSED_ON = ["KINETIC_USER_DATA"];
const PASSED_ON_LINUX = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "XDG_RUNTIME_DIR",
  "XDG_SESSION_TYPE",
  "XDG_CONFIG_HOME",
];

/** The JSON that sets up an MCP client for `folders`, with this install's own path. */
export function setupBlock(folders: readonly string[], install: Install): string {
  const { platform, execPath, script, bridge, env } = install;
  const win = platform === "win32";
  const names = platform === "linux" ? [...PASSED_ON, ...PASSED_ON_LINUX] : PASSED_ON;
  const set: Record<string, string> = win ? { ELECTRON_RUN_AS_NODE: "1" } : {};
  for (const name of names) if (env[name]) set[name] = env[name];
  const kinetic = {
    // an AppImage's own program is in a folder that goes away with this run
    command: (platform === "linux" && env.APPIMAGE) || execPath,
    args: [...(win ? [bridge] : []), ...(script ? [script] : []), "mcp", ...folders],
    ...(Object.keys(set).length > 0 ? { env: set } : {}),
  };
  // plain ASCII: Windows' clipboard commands garble anything else, and the JSON means the same
  return JSON.stringify({ mcpServers: { kinetic } }, null, 2).replace(
    /[\u0080-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Why a Mac app can't be set up for agents yet: Kinetic's own words, said unquoted. */
export const appNotInstalled = say`Kinetic runs from a place that won't last: move it to the Applications folder first`;

/** The setup block of this run's own install: the one `kinetic mcp --config` prints and Settings
    copies. `added` goes after the folders. Throws for a folder that can't be used, and for a Mac
    app whose path won't last. */
export async function ownSetupBlock(
  folders: readonly string[],
  added: readonly string[] = [],
): Promise<string> {
  // A disk image, and the place macOS runs a fresh download from (App Translocation), are
  // read-only; a folder someone keeps an app in isn't, on another drive either.
  if (process.platform === "darwin")
    await access(process.execPath, constants.W_OK).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "EROFS") throw new CodedError("appNotInstalled", {}, appNotInstalled);
    });
  const script = process.defaultApp ? process.argv[1] : undefined;
  return setupBlock([...(await resolveProjects(folders)), ...added], {
    platform: process.platform,
    execPath: process.execPath,
    ...(script === undefined ? {} : { script: path.resolve(script) }),
    // beside main.cjs, the one bundle the window and the commands both run from
    bridge: path.join(path.dirname(fileURLToPath(import.meta.url)), "mcp-bridge.cjs"),
    env: { ...process.env, KINETIC_USER_DATA: userDataFromEnv() },
  });
}
