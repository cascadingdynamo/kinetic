// Checks the release packages in a folder before anyone installs them.
// Usage: node scripts/package/verify.mjs <dir> --kind release|build
//        (prints each problem; exit 1 if any)
//
// Versions (docs/VERSIONING.md "Build versions"): every package file name and the `version:` of
// latest.yml / latest-linux.yml must fit the kind. A release is the plain next version
// (`npm run version:next`); any other build is <next>-<N>. All of them must state one version.
//
// For each of the Windows installer, the AppImage and the .deb: it exists and is over 50 MB, it
// unpacks, its app.asar holds dist/main.cjs and what the component bundler needs (BUNDLER_FILES),
// it carries no native esbuild binary (the bundler is esbuild-wasm, ADR 0019),
// no test-*.cjs, .tsbuildinfo or test-run dist claim ships, and its dist/ui.js is not React's
// development build (REACT_DEV_MARKERS; issue #40). The AppImage's AppRun must turn the sandbox off only
// when `unshare -Ur true` fails (Decision B). The embedded kinetic.desktop of the AppImage and the
// .deb must say Name=Kinetic, Icon=kinetic and StartupWMClass=kinetic (the app's Wayland app_id /
// X11 WM_CLASS, WM_CLASS in apps/desktop/src/main/app-identity.ts), or the taskbar shows a
// generic icon. The .deb's control file must say Version: X.Y.Z~N for build X.Y.Z-N (X.Y.Z for
// a release) and License: GPL-3.0-or-later. The update metadata (latest.yml, latest-linux.yml; a
// future updater reads them, issue #27) must exist and name this build's installer and AppImage.
// Every package, and the win-unpacked / linux-unpacked trees electron-builder leaves, must carry
// the licence files next to the executable (LICENCES below).
// Every tool runs with an argument array, never a shell.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../is-main.mjs";
import { checkVersion, gitVersions } from "./version.mjs";

const MB = 1024 * 1024;

/** Each package: its kind, the target that builds it, and its file name (the version is $1). */
export const PACKAGES = [
  {
    kind: "win",
    target: "win",
    pattern: /^Kinetic-(.+)-windows-x64-setup\.exe$/,
    name: "Kinetic-<v>-windows-x64-setup.exe",
  },
  {
    kind: "appimage",
    target: "linux",
    pattern: /^Kinetic-(.+)-linux-x64\.AppImage$/,
    name: "Kinetic-<v>-linux-x64.AppImage",
  },
  {
    kind: "deb",
    target: "linux",
    pattern: /^kinetic_(.+)_amd64\.deb$/,
    name: "kinetic_<v>_amd64.deb",
  },
];

/** What the component bundler needs in app.asar: its process's file and esbuild.wasm (bundler/esbuild-wasm-guarded.ts). */
const BUNDLER_FILES = ["dist/bundler-worker.cjs", "node_modules/esbuild-wasm/esbuild.wasm"];
/** A native esbuild package, which no package needs any more. */
const NATIVE_ESBUILD = /(?:^|\/)node_modules\/(esbuild|@esbuild\/[^/]+)\//;

/** The AppRun of toolset appimage 1.0.3: `--no-sandbox` only when the namespace probe fails. */
const APPRUN_GUARD = /!\s*unshare -Ur true[^\n]*\n\s*NO_SANDBOX=\(--no-sandbox\)/;

/** Runs `cmd args` (no shell); resolves with its exit code and the end of its stderr. */
function run(cmd, args, cwd) {
  return new Promise((done) => {
    let err = "";
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    child.stderr.on("data", (d) => {
      err = (err + d).slice(-2000);
    });
    child.on("error", (e) => done({ code: -1, err: e.message }));
    child.on("exit", (code, signal) =>
      done({ code: code ?? -1, err: err || String(signal ?? "") }),
    );
  });
}

async function mustRun(cmd, args, cwd) {
  const r = await run(cmd, args, cwd);
  if (r.code !== 0) throw new Error(`${cmd} ${args[0]} failed (${r.code}): ${r.err.trim()}`);
}

async function sevenZipPath() {
  const lib = createRequire(import.meta.url)("app-builder-lib/out/toolsets/7zip.js");
  return lib.getPath7za();
}

/** Every file path under `root`, relative, with "/" separators. */
function walk(root) {
  const out = [];
  const visit = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else out.push(relative(root, p).split(sep).join("/"));
    }
  };
  visit(root);
  return out;
}

/**
 * An asar archive's header: the JSON tree after 16 bytes, and where file data starts (after the
 * header pickle, whose size is at byte 4).
 */
async function asarHeader(fh) {
  const head = Buffer.alloc(16);
  if ((await fh.read(head, 0, 16, 0)).bytesRead !== 16) throw new Error("app.asar is cut short");
  const len = head.readUInt32LE(12);
  const json = Buffer.alloc(len);
  if ((await fh.read(json, 0, len, 16)).bytesRead !== len) {
    throw new Error("app.asar's header is cut short");
  }
  return { tree: JSON.parse(json.toString("utf8")), dataStart: 8 + head.readUInt32LE(4) };
}

/** The file paths an asar archive lists. */
async function asarFiles(file) {
  const fh = await open(file, "r");
  try {
    const { tree } = await asarHeader(fh);
    const out = [];
    const visit = (node, prefix) => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (child.files) visit(child, p);
        else out.push(p);
      }
    };
    visit(tree, "");
    return out;
  } finally {
    await fh.close();
  }
}

/**
 * The text of `path` ("/" separated) inside an asar archive, or undefined if it is not packed in
 * it. Throws if the archive ends before the file does (a short read would leave a zero-filled
 * tail, which no check could tell from real text).
 */
async function asarText(file, path) {
  const fh = await open(file, "r");
  try {
    const { tree, dataStart } = await asarHeader(fh);
    let node = tree;
    for (const part of path.split("/")) node = node?.files?.[part];
    if (!node || node.files || node.unpacked || node.offset === undefined) return undefined;
    const buf = Buffer.alloc(node.size);
    const { bytesRead } = await fh.read(buf, 0, node.size, dataStart + Number(node.offset));
    if (bytesRead !== node.size) {
      throw new Error(`app.asar is cut short in ${path} (read ${bytesRead} of ${node.size} bytes)`);
    }
    return buf.toString("utf8");
  } finally {
    await fh.close();
  }
}

/**
 * Text only React's development build leaves in the UI bundle: a string from its dev-only stack
 * code, and the module paths esbuild writes as comments (and into the inline source map). The
 * production build has neither (issue #40).
 */
const REACT_DEV_MARKERS = ["react-stack-top-frame", ".development.js"];

/** Problems with the packaged UI bundle (dist/ui.js in the app.asar `file`). */
async function checkUiBundle(file, label) {
  let ui;
  try {
    ui = await asarText(file, "dist/ui.js");
  } catch (e) {
    return [`${label}: ${e instanceof Error ? e.message : String(e)}`];
  }
  if (ui === undefined) return [`${label}: app.asar has no dist/ui.js`];
  if (ui.length === 0) return [`${label}: app.asar has an empty dist/ui.js`];
  const found = REACT_DEV_MARKERS.filter((m) => ui.includes(m));
  return found.length === 0
    ? []
    : [
        `${label}: dist/ui.js holds React's development build (${found.join(", ")}); package builds must define NODE_ENV as production`,
      ];
}

/** The lines the packaged .desktop entry must hold (each a whole line). */
const DESKTOP_LINES = ["Name=Kinetic", "Icon=kinetic", "StartupWMClass=kinetic"];

/** Checks the .desktop entry at `rel` under `root`. */
async function checkDesktop(root, rel, label) {
  const file = join(root, rel);
  if (!existsSync(file)) return [`${label}: no ${rel}`];
  const lines = (await readFile(file, "utf8")).split(/\r?\n/);
  return DESKTOP_LINES.filter((l) => !lines.includes(l)).map(
    (l) => `${label}: kinetic.desktop has no ${l}`,
  );
}

/** Kinetic's licence and notices (extraFiles) and Electron's own, next to the executable. */
const LICENCES = [
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "LICENSE.electron.txt",
  "LICENSES.chromium.html",
];

/** The licence files missing from the app folder `base` ("" or ending in "/") of `files`. */
function missingLicences(files, base, label) {
  return LICENCES.filter((l) => !files.includes(`${base}${l}`)).map(
    (l) => `${label}: no ${l} next to the executable`,
  );
}

/** What `extraResources` puts under the app's resources: the Example template's folder, and the
    starter font, never without its licence. */
const RESOURCES = [
  "resources/templates/example/project.json",
  "resources/fonts/Inter-Bold.ttf",
  "resources/fonts/LICENSE.txt",
];
function missingResources(files, base, label) {
  return RESOURCES.filter((p) => !files.includes(`${base}${p}`)).map((p) => `${label}: no ${p}`);
}

/** Files that must never ship: test-only entries, TypeScript's build cache and a test run's
    claim on dist (apps/desktop/bin/dist-use.mjs). */
const isTestFile = (p) =>
  /(^|\/)test-[^/]*\.cjs$/.test(p) ||
  /(^|\/)\.tsbuildinfo$/.test(p) ||
  /(^|\/)\.in-use-\d+\.json$/.test(p);

/** Checks one installed app folder (the one holding resources/app.asar). */
async function checkApp(root, label) {
  const problems = [];
  const files = walk(root);
  const asar = files.find((f) => f === "resources/app.asar" || f.endsWith("/resources/app.asar"));
  if (!asar) return [`${label}: no resources/app.asar`];
  const base = asar.slice(0, -"resources/app.asar".length);
  const inAsar = await asarFiles(join(root, asar));
  if (!inAsar.includes("dist/main.cjs")) problems.push(`${label}: app.asar has no dist/main.cjs`);
  problems.push(...(await checkUiBundle(join(root, asar), label)));
  problems.push(...missingLicences(files, base, label));
  problems.push(...missingResources(files, base, label));

  for (const f of BUNDLER_FILES)
    if (!inAsar.includes(f)) problems.push(`${label}: app.asar has no ${f}`);
  const natives = new Set(
    [...files, ...inAsar].map((f) => NATIVE_ESBUILD.exec(f)?.[1]).filter(Boolean),
  );
  for (const p of natives) problems.push(`${label}: carries the native ${p}`);

  for (const f of [...files, ...inAsar.map((f) => `app.asar/${f}`)].filter(isTestFile)) {
    problems.push(`${label}: ships ${f}`);
  }
  return problems;
}

async function checkWin(file, tmp, label) {
  const z = await sevenZipPath();
  const nsis = join(tmp, "nsis");
  await mustRun(z, ["x", "-bd", "-y", `-o${nsis}`, file]);
  const app7z = join(nsis, "$PLUGINSDIR", "app-64.7z");
  if (!existsSync(app7z)) return [`${label}: no $PLUGINSDIR/app-64.7z inside`];
  const app = join(tmp, "app");
  await mustRun(z, ["x", "-bd", "-y", `-o${app}`, app7z]);
  return checkApp(app, label);
}

async function checkAppImage(file, tmp, label) {
  await mustRun(resolve(file), ["--appimage-extract"], tmp);
  const root = join(tmp, "squashfs-root");
  const problems = await checkApp(root, label);
  problems.push(...(await checkDesktop(root, "kinetic.desktop", label)));
  const appRun = join(root, "AppRun");
  const text = existsSync(appRun) ? await readFile(appRun, "utf8") : "";
  if (!APPRUN_GUARD.test(text)) {
    problems.push(`${label}: AppRun does not guard --no-sandbox with "unshare -Ur true"`);
  }
  return problems;
}

async function checkDeb(file, tmp, label) {
  const parts = join(tmp, "parts");
  await mkdir(parts);
  await mustRun("ar", ["x", resolve(file)], parts);
  const data = readdirSync(parts).find((f) => f.startsWith("data.tar"));
  if (!data) return [`${label}: no data.tar.* inside`];
  const root = join(tmp, "data");
  await mkdir(root);
  await mustRun("tar", ["-xf", join(parts, data), "-C", root]);
  return [
    ...(await checkApp(root, label)),
    ...(await checkDesktop(root, "usr/share/applications/kinetic.desktop", label)),
    ...(await checkDebControl(parts, tmp, label)),
  ];
}

/** The .deb's licence (the repo's, staged by stage.mjs into the app's package.json). */
const DEB_LICENSE = "GPL-3.0-or-later";

/**
 * The .deb control Version for package version `v`: a build's -N becomes ~N (0.6.0-7 ->
 * 0.6.0~7, which dpkg sorts before the 0.6.0 release), a release stays X.Y.Z.
 */
export const debVersion = (v) => v.replace(/-(\d+)$/, "~$1");

/** Checks the control file's Version (it must match the file name's version) and License. */
async function checkDebControl(parts, tmp, label) {
  const tarball = readdirSync(parts).find((f) => f.startsWith("control.tar"));
  if (!tarball) return [`${label}: no control.tar.* inside`];
  const dir = join(tmp, "control");
  await mkdir(dir);
  await mustRun("tar", ["-xf", join(parts, tarball), "-C", dir]);
  const file = join(dir, "control");
  if (!existsSync(file)) return [`${label}: no control file in control.tar.*`];
  const text = await readFile(file, "utf8");
  const field = (name) => new RegExp(`^${name}:[ \\t]*(.*?)\\s*$`, "m").exec(text)?.[1] ?? "";
  const problems = [];
  const want = debVersion(PACKAGES.find((p) => p.kind === "deb").pattern.exec(label)[1]);
  const version = field("Version");
  if (version !== want)
    problems.push(`${label}: control Version is "${version}", expected "${want}"`);
  const license = field("License");
  if (license !== DEB_LICENSE) {
    problems.push(`${label}: control License is "${license}", expected "${DEB_LICENSE}"`);
  }
  return problems;
}

/** Update metadata electron-builder writes, and the package kind its `path:` must name. */
const METADATA = [
  { file: "latest.yml", kind: "win", target: "win" },
  { file: "latest-linux.yml", kind: "appimage", target: "linux" },
];

/** The `name:` value of a small YAML file (electron-builder's update metadata), or "". */
const yamlField = (text, name) =>
  new RegExp(`^${name}:\\s*['"]?(.+?)['"]?\\s*$`, "m").exec(text)?.[1] ?? "";

/**
 * Problems with the versions of `targets`' packages and update metadata in `dir`: each must fit
 * `expected` ({ kind: "release" | "build", next, latest }; see version.mjs) and all must state
 * one version. `missing: false` leaves out "missing ..." (verify reports those itself).
 */
export async function versionProblems(
  dir,
  expected,
  targets = ["linux", "win"],
  { missing = true } = {},
) {
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const problems = [];
  const seen = new Map();
  const fits = (v, source, label) => {
    const why = checkVersion(v, expected);
    if (why) problems.push(`${label}${why}`);
    else seen.set(v, [...new Set([...(seen.get(v) ?? []), source])]);
  };
  for (const p of PACKAGES.filter((p) => targets.includes(p.target))) {
    const found = names.filter((n) => p.pattern.test(n));
    if (found.length === 0 && missing) problems.push(`missing ${p.name}`);
    for (const n of found) fits(p.pattern.exec(n)[1], "packages", `${n}: `);
  }
  for (const m of METADATA.filter((m) => targets.includes(m.target))) {
    if (!names.includes(m.file)) {
      if (missing) problems.push(`missing ${m.file} (update metadata)`);
      continue;
    }
    const text = await readFile(join(dir, m.file), "utf8");
    fits(yamlField(text, "version"), m.file, `${m.file}: version `);
  }
  if (seen.size > 1) {
    const list = [...seen].map(([v, from]) => `${v} (${from.join(", ")})`).join(", ");
    problems.push(`versions differ: ${list}`);
  }
  return problems;
}

/** Problems with the update metadata; `found` maps a package kind to its file name. */
async function checkMetadata(dir, names, found) {
  const problems = [];
  for (const m of METADATA) {
    if (!names.includes(m.file)) {
      problems.push(`missing ${m.file} (update metadata)`);
      continue;
    }
    const want = found[m.kind];
    if (!want) continue; // the missing package is already reported
    const text = await readFile(join(dir, m.file), "utf8");
    const path = yamlField(text, "path");
    if (path !== want) problems.push(`${m.file}: path is "${path}", expected "${want}"`);
  }
  return problems;
}

const CHECKS = { win: checkWin, appimage: checkAppImage, deb: checkDeb };

/**
 * The problems with the packages in `dir` (empty = ok). `expected` is the version rule they must
 * fit ({ kind, next, latest }, see versionProblems). `minBytes` is the size floor (50 MB; the
 * tests lower it for their tiny fakes).
 */
export async function verify(dir, { minBytes = 50 * MB, expected } = {}) {
  if (!expected) throw new Error("verify needs the expected version: { kind, next, latest }");
  const problems = [];
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const byKind = {};
  for (const p of PACKAGES) {
    const found = names.filter((n) => p.pattern.test(n));
    if (found.length !== 1) {
      problems.push(
        found.length === 0 ? `missing ${p.name}` : `more than one ${p.name}: ${found.join(", ")}`,
      );
      continue;
    }
    const label = found[0];
    byKind[p.kind] = label;
    const file = join(dir, label);
    const size = statSync(file).size;
    if (size <= minBytes) {
      problems.push(`${label}: ${(size / MB).toFixed(1)} MB, expected over ${minBytes / MB} MB`);
    }
    const tmp = await mkdtemp(join(tmpdir(), "kinetic-verify-"));
    try {
      problems.push(...(await CHECKS[p.kind](file, tmp, label)));
    } catch (e) {
      problems.push(`${label}: could not unpack: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  problems.push(...(await checkMetadata(dir, names, byKind)));
  problems.push(...(await versionProblems(dir, expected, ["linux", "win"], { missing: false })));
  // electron-builder's own unpacked trees (absent when only the packages were copied somewhere).
  for (const tree of ["win-unpacked", "linux-unpacked"]) {
    const root = join(dir, tree);
    if (existsSync(root)) problems.push(...missingLicences(walk(root), "", tree));
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const dir = args[0];
  const kind = args[args.indexOf("--kind") + 1];
  if (
    !dir ||
    dir.startsWith("--") ||
    !args.includes("--kind") ||
    !["release", "build"].includes(kind)
  ) {
    console.error("usage: node scripts/package/verify.mjs <dir> --kind release|build");
    process.exit(2);
  }
  // Only an "ok:" line means the packages passed: every other way out prints a problem.
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(
      `problem: ${resolve(dir)} ${existsSync(dir) ? "is not a folder" : "does not exist"}`,
    );
    process.exit(1);
  }
  let problems;
  try {
    const repo = resolve(fileURLToPath(import.meta.url), "../../..");
    const expected = { kind, ...gitVersions(repo) };
    console.log(
      `Expecting ${kind} versions: next ${expected.next}, latest tag ${expected.latest ?? "none"}`,
    );
    problems = await verify(dir, { expected });
  } catch (e) {
    problems = [`verify could not run: ${e instanceof Error ? e.message : String(e)}`];
  }
  for (const p of problems) console.error(`problem: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(
    `ok: ${PACKAGES.length} packages and their update metadata in ${dir}, ${kind} versions`,
  );
}
