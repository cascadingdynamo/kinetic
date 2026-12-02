// Stages the minimal app folder electron-builder packs: package.json, the esbuild output
// (without test-only files) and production node_modules for ONE target platform.
// Usage: node scripts/package/stage.mjs --target linux|win [--out <dir>] [--version <semver>]
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const OS = { linux: "linux", win: "win32" };

async function esbuildVersion() {
  const lock = JSON.parse(await readFile(join(repo, "package-lock.json"), "utf8"));
  const v = lock.packages?.["node_modules/esbuild"]?.version;
  if (!v) throw new Error("esbuild is not in package-lock.json");
  return v;
}

export async function stage({ target, out, version }) {
  if (!OS[target]) throw new Error(`unknown target "${target}" (linux or win)`);
  const desktop = join(repo, "apps/desktop");
  // shell:true is needed for npm.cmd on Windows; the arguments are fixed strings, no paths.
  await run(npm, ["run", "build", "-w", "@kinetic/desktop"], {
    cwd: repo,
    shell: process.platform === "win32",
  });
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(join(desktop, "dist"), join(out, "dist"), {
    recursive: true,
    filter: (src) => {
      const name = src.slice(join(desktop, "dist").length + 1);
      return !(/^test-[^/\\]*\.cjs$/.test(name) || name === "test" || name === "src");
    },
  });
  const pkg = {
    name: "kinetic",
    productName: "Kinetic",
    version,
    main: "dist/main.cjs",
    // The window's app_id on Wayland/KDE/GNOME: matches the installed kinetic.desktop.
    desktopName: "kinetic.desktop",
    dependencies: { esbuild: await esbuildVersion() },
  };
  await writeFile(join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  await run(
    npm,
    ["install", "--omit=dev", "--no-audit", "--no-fund", `--os=${OS[target]}`, "--cpu=x64"],
    { cwd: out, shell: process.platform === "win32" },
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : dflt;
  };
  const rootPkg = JSON.parse(await readFile(join(repo, "package.json"), "utf8"));
  const target = opt("target", process.platform === "win32" ? "win" : "linux");
  await stage({
    target,
    out: resolve(opt("out", join(repo, "apps/desktop/release/app"))),
    version: opt("version", rootPkg.version ?? "0.0.0"),
  });
}
