// Checks the release packages in a folder before anyone installs them.
// Usage: node scripts/package/verify.mjs <dir>   (prints each problem; exit 1 if any)
//
// For each of the Windows installer, the AppImage and the .deb: it exists and is over 50 MB, it
// unpacks, its app.asar holds dist/main.cjs, it carries only its own platform's esbuild binary,
// and no test-*.cjs ships. The AppImage's AppRun must turn the sandbox off only when
// `unshare -Ur true` fails (Decision B). The embedded kinetic.desktop of the AppImage and the
// .deb must say Name=Kinetic, Icon=kinetic and StartupWMClass=kinetic (the app's Wayland app_id /
// X11 WM_CLASS, WM_CLASS in apps/desktop/src/main/app-identity.ts), or the taskbar shows a
// generic icon. The update metadata (latest.yml, latest-linux.yml; a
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
import { pathToFileURL } from "node:url";

const MB = 1024 * 1024;

const PACKAGES = [
  {
    kind: "win",
    pattern: /^Kinetic-.+-windows-x64-setup\.exe$/,
    name: "Kinetic-<v>-windows-x64-setup.exe",
  },
  {
    kind: "appimage",
    pattern: /^Kinetic-.+-linux-x64\.AppImage$/,
    name: "Kinetic-<v>-linux-x64.AppImage",
  },
  { kind: "deb", pattern: /^kinetic_.+_amd64\.deb$/, name: "kinetic_<v>_amd64.deb" },
];

/** The esbuild package each target must carry, and the file inside it. */
const ESBUILD = {
  win: { pkg: "win32-x64", bin: "esbuild.exe" },
  linux: { pkg: "linux-x64", bin: "bin/esbuild" },
};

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

/** The file paths an asar archive lists (its header is a JSON tree after 16 bytes). */
async function asarFiles(file) {
  const fh = await open(file, "r");
  try {
    const head = Buffer.alloc(16);
    await fh.read(head, 0, 16, 0);
    const len = head.readUInt32LE(12);
    const json = Buffer.alloc(len);
    await fh.read(json, 0, len, 16);
    const out = [];
    const visit = (node, prefix) => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (child.files) visit(child, p);
        else out.push(p);
      }
    };
    visit(JSON.parse(json.toString("utf8")), "");
    return out;
  } finally {
    await fh.close();
  }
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

const isTestFile = (p) => /(^|\/)test-[^/]*\.cjs$/.test(p);

/** Checks one installed app folder (the one holding resources/app.asar). */
async function checkApp(root, target, label) {
  const problems = [];
  const files = walk(root);
  const asar = files.find((f) => f === "resources/app.asar" || f.endsWith("/resources/app.asar"));
  if (!asar) return [`${label}: no resources/app.asar`];
  const base = asar.slice(0, -"resources/app.asar".length);
  const inAsar = await asarFiles(join(root, asar));
  if (!inAsar.includes("dist/main.cjs")) problems.push(`${label}: app.asar has no dist/main.cjs`);
  problems.push(...missingLicences(files, base, label));

  const want = ESBUILD[target];
  const unpacked = `${base}resources/app.asar.unpacked/node_modules/@esbuild/`;
  if (!files.includes(`${unpacked}${want.pkg}/${want.bin}`)) {
    problems.push(`${label}: no @esbuild/${want.pkg}/${want.bin}`);
  }
  const others = new Set(
    files
      .map((f) => /(?:^|\/)node_modules\/@esbuild\/([^/]+)\//.exec(f)?.[1])
      .filter((p) => p && p !== want.pkg),
  );
  for (const p of others)
    problems.push(`${label}: carries @esbuild/${p} (only ${want.pkg} belongs)`);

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
  return checkApp(app, "win", label);
}

async function checkAppImage(file, tmp, label) {
  await mustRun(resolve(file), ["--appimage-extract"], tmp);
  const root = join(tmp, "squashfs-root");
  const problems = await checkApp(root, "linux", label);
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
    ...(await checkApp(root, "linux", label)),
    ...(await checkDesktop(root, "usr/share/applications/kinetic.desktop", label)),
  ];
}

/** Update metadata electron-builder writes, and the package kind its `path:` must name. */
const METADATA = [
  { file: "latest.yml", kind: "win" },
  { file: "latest-linux.yml", kind: "appimage" },
];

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
    const path = /^path:\s*['"]?(.+?)['"]?\s*$/m.exec(text)?.[1] ?? "";
    if (path !== want) problems.push(`${m.file}: path is "${path}", expected "${want}"`);
  }
  return problems;
}

const CHECKS = { win: checkWin, appimage: checkAppImage, deb: checkDeb };

/**
 * The problems with the packages in `dir` (empty = ok). `minBytes` is the size floor (50 MB; the
 * tests lower it for their tiny fakes).
 */
export async function verify(dir, { minBytes = 50 * MB } = {}) {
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
  // electron-builder's own unpacked trees (absent when only the packages were copied somewhere).
  for (const tree of ["win-unpacked", "linux-unpacked"]) {
    const root = join(dir, tree);
    if (existsSync(root)) problems.push(...missingLicences(walk(root), "", tree));
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: node scripts/package/verify.mjs <dir>");
    process.exit(2);
  }
  const problems = await verify(dir);
  for (const p of problems) console.error(`problem: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(`ok: ${PACKAGES.length} packages and their update metadata in ${dir}`);
}
