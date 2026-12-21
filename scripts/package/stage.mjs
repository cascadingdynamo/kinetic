// Stages the minimal app folder electron-builder packs: package.json, the esbuild output
// (without test-only files) and production node_modules (esbuild-wasm) for ONE target platform.
// Usage: node scripts/package/stage.mjs [--target linux|win|mac] [--out <dir>]
//        [--release | --run <N> | --version <v>]  (the version rule of npm run package)
import { execFile } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { isMain } from "../is-main.mjs";
import { buildVersion, gitVersions, packageArgs } from "./version.mjs";

const run = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const OS = { linux: "linux", win: "win32", mac: "darwin" };

/** The component bundler (esbuild-wasm, ADR 0019): the app's one npm dependency. */
async function esbuildWasmVersion() {
  const lock = JSON.parse(await readFile(join(repo, "package-lock.json"), "utf8"));
  const v = lock.packages?.["node_modules/esbuild-wasm"]?.version;
  if (!v) throw new Error("esbuild-wasm is not in package-lock.json");
  return v;
}

/** The file stage() leaves in its folder, so a later stage knows the folder is its own. */
export const STAGE_MARKER = ".kinetic-stage";

/** Every name stage() writes into its folder: the only names it ever deletes there. */
const STAGE_NAMES = [STAGE_MARKER, "dist", "node_modules", "package.json", "package-lock.json"];

/**
 * Whether `name` (a path under apps/desktop/dist) goes into the package: not the test-only
 * entries, the test and source folders, TypeScript's build cache (.tsbuildinfo), or the build
 * stamp the dev launcher reads (build-mode.json, apps/desktop/bin/stale.mjs).
 */
export function shipsFromDist(name) {
  return !(
    /^test-[^/\\]*\.cjs$/.test(name) ||
    name === "test" ||
    name === "src" ||
    name === ".tsbuildinfo" ||
    name === "build-mode.json" ||
    // a test run's claim on dist (apps/desktop/bin/dist-use.mjs)
    /^\.in-use-\d+\.json$/.test(name)
  );
}

/**
 * `p` with every link resolved: its realpath, or for a path that does not exist yet the
 * realpath of its nearest existing parent plus the rest. So a linked route compares as the
 * folder it really reaches.
 */
export function realPath(p) {
  let head = resolve(p);
  const rest = [];
  while (!existsSync(head)) {
    const up = dirname(head);
    if (up === head) break;
    rest.unshift(basename(head));
    head = up;
  }
  return join(realpathSync(head), ...rest);
}

/**
 * True when `child` is `parent` itself or inside it. On Windows paths compare without case,
 * like the file system does.
 */
export function within(child, parent, platform = process.platform) {
  const fold = (p) => (platform === "win32" ? p.toLowerCase() : p);
  const rel = relative(fold(parent), fold(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Throws unless `dir` is safe to delete and recreate as the staging folder. Paths compare as
 * real paths, so a link cannot route around the check. Allowed are only:
 * - inside the repo, a folder under apps/desktop/release, except the build output (out);
 * - outside it, a folder that does not exist yet, is empty, or holds an earlier stage (it has
 *   STAGE_MARKER). Never the filesystem root, the home or temp folder, or one holding them.
 * Either way the folder may hold only names stage() writes (STAGE_NAMES): anything else is
 * someone's file, and would end up in the package.
 * A typo like `--out .`, `--out apps/desktop` or `--out ~/Documents` would otherwise delete it.
 */
export function assertSafeStageDir(dir, { platform = process.platform } = {}) {
  const d = realPath(dir);
  const root = realpathSync(repo);
  const release = join(root, "apps/desktop/release");
  const output = join(release, "out");
  const has = (child, parent) => within(child, parent, platform);
  const refuse = (why) => {
    throw new Error(`refusing to stage into ${d}: ${why}`);
  };
  const inRepo = has(d, root);
  if (inRepo) {
    if (has(release, d) || !has(d, release))
      refuse("inside the repo, only apps/desktop/release/<folder>");
    if (has(d, output)) refuse("that is the build output");
  } else {
    if (has(root, d)) refuse("it holds the repo");
    if (d === dirname(d)) refuse("the filesystem root");
    if (has(realPath(homedir()), d)) refuse("it is or holds the home folder");
    if (has(realPath(tmpdir()), d)) refuse("it is or holds the temp folder");
  }
  if (!existsSync(d)) return;
  if (!lstatSync(d).isDirectory()) refuse("it is not a folder");
  const names = readdirSync(d);
  if (!inRepo && names.length > 0 && !names.includes(STAGE_MARKER))
    refuse(`it holds files and no ${STAGE_MARKER} from an earlier stage`);
  const foreign = names.filter((n) => !STAGE_NAMES.includes(n));
  if (foreign.length > 0) refuse(`it holds files stage did not write: ${foreign.join(", ")}`);
}

/**
 * Deletes what an earlier stage wrote into `out` (only STAGE_NAMES; the folder stays). Checks the
 * folder again first, so nothing that changed since an earlier check is deleted.
 */
export async function clearStage(out) {
  assertSafeStageDir(out);
  for (const n of STAGE_NAMES) await rm(join(out, n), { recursive: true, force: true });
}

/**
 * The staged app's package.json. electron-builder reads its metadata: `license` and `homepage`
 * become the .deb control file's License and Homepage (the maintainer and copyright are in
 * electron-builder.config.cjs). The licence is the repo's own (the root package.json).
 */
export function stagedPackageJson({ version, esbuildWasm }) {
  const root = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
  return {
    name: "kinetic",
    productName: "Kinetic",
    version,
    license: root.license,
    homepage: "https://github.com/cascadingdynamo/kinetic",
    main: "dist/main.cjs",
    // The window's app_id on Wayland/KDE/GNOME: matches the installed kinetic.desktop.
    desktopName: "kinetic.desktop",
    dependencies: { "esbuild-wasm": esbuildWasm },
  };
}

/** Builds the desktop app into apps/desktop/dist, with `env` as the build's environment. */
async function buildApp(env) {
  // shell:true is needed for npm.cmd on Windows; the arguments are fixed strings, no paths.
  await run(npm, ["run", "build", "-w", "@kinetic/desktop"], {
    cwd: repo,
    env,
    shell: process.platform === "win32",
  });
}

/**
 * The environment of a staged app's build: KINETIC_PACKAGE_BUILD=1 makes it a package build
 * (apps/desktop/build-defines.mjs: React's production build, and lenient UI strings). Set here,
 * so `node scripts/package/stage.mjs` on its own stages the same app `npm run package` does.
 */
export function stageBuildEnv(env = process.env) {
  return { ...env, KINETIC_PACKAGE_BUILD: "1" };
}

/** `build` replaces the app build (tests only); it gets the build's environment. */
export async function stage({ target, out, version, build = buildApp }) {
  if (!OS[target]) throw new Error(`unknown target "${target}" (linux, win or mac)`);
  assertSafeStageDir(out);
  const desktop = join(repo, "apps/desktop");
  await build(stageBuildEnv());
  // The build takes a while: clearStage checks the folder again right before deleting.
  await clearStage(out);
  await mkdir(out, { recursive: true });
  await cp(join(desktop, "dist"), join(out, "dist"), {
    recursive: true,
    filter: (src) => shipsFromDist(src.slice(join(desktop, "dist").length + 1)),
  });
  const pkg = stagedPackageJson({ version, esbuildWasm: await esbuildWasmVersion() });
  await writeFile(join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  // Marks the folder as a stage, so the next stage() may delete it (assertSafeStageDir).
  await writeFile(join(out, STAGE_MARKER), "Kinetic staging folder, recreated by stage.mjs\n");
  await run(
    npm,
    [
      "install",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      `--os=${OS[target]}`,
      `--cpu=${target === "mac" ? process.arch : "x64"}`,
    ],
    { cwd: out, shell: process.platform === "win32" },
  );
}

/** The flags a direct stage.mjs run takes. */
const STAGE_FLAGS = ["--target", "--out", "--release", "--run", "--version"];

/**
 * The options of a direct `node scripts/package/stage.mjs` run: --target linux|win (default this
 * platform's), --out <dir> (default apps/desktop/release/app) and the version flags of
 * `npm run package` (--release, --run <N>, --version <v>), which choose and check the version
 * the same way (version.mjs). `versions` gives { next, latest } from the tags; it is read only
 * once every flag has been checked. An unknown flag (a typo such as --ouput) and a flag without a
 * value are refused, so a typo never falls back to a default folder or version.
 */
export function stageArgs(args, versions, env = process.env) {
  // A flag's value never starts with "--" (refused below), so every "--" word must be a flag.
  const unknown = args.find((a) => a.startsWith("--") && !STAGE_FLAGS.includes(a));
  if (unknown !== undefined) {
    throw new Error(`unknown flag "${unknown}" (known: ${STAGE_FLAGS.join(", ")})`);
  }
  const value = (name, dflt) => {
    const i = args.indexOf(`--${name}`);
    if (i < 0) return dflt;
    const v = args[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`--${name} needs a value`);
    return v;
  };
  const target = value("target", { win32: "win", darwin: "mac" }[process.platform] ?? "linux");
  if (!OS[target]) throw new Error(`unknown target "${target}" (linux, win or mac)`);
  const out = resolve(value("out", join(repo, "apps/desktop/release/app")));
  const { kind, run, given } = packageArgs(args, env);
  const version = buildVersion({ kind, ...versions(), run, given });
  return { target, out, version };
}

if (isMain(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    // Every flag and the version are checked before anything is built or deleted.
    const o = stageArgs(args, () => gitVersions(repo));
    console.log(`Staging Kinetic ${o.version} for ${o.target} in ${o.out}`);
    await stage(o);
  } catch (e) {
    console.error(`stage: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
