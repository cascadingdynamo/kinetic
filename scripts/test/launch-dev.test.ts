import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jsonMarker, markerCode, waitForMarker } from "./marker.js";

const launcher = resolve(import.meta.dirname, "../../apps/desktop/bin/launch-dev.mjs");
const TEXT_START = "Kinetic couldn't start. Details are in ";
const TEXT_BUILD = "Kinetic couldn't build. Details are in ";
const TEXT_IN_USE =
  "A test run is using this copy of Kinetic. Open it again when the run finishes.";
/** build.mjs's exit code when a test run's claim on dist refuses the build (bin/dist-use.mjs). */
const IN_USE = 75;

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "kinetic-launch-dev-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** An executable node script (shebang = the node running the test, so no PATH is needed). */
function script(path: string, body: string) {
  writeFileSync(path, `#!${process.execPath}\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** A fake checkout, a fake Electron, fake dialog tools that record their arguments. */
function fixture(opts: { electronBody?: string; tools?: string[]; build?: string } = {}) {
  const repo = join(tmp, "repo");
  const desktop = join(repo, "apps/desktop");
  mkdirSync(join(desktop, "src"), { recursive: true });
  mkdirSync(join(desktop, "dist"), { recursive: true });
  writeFileSync(join(desktop, "dist/main.cjs"), "");
  // A dev build's stamp (bin/stale.mjs): built in the mode the launcher wants.
  writeFileSync(
    join(desktop, "dist/build-mode.json"),
    '{"nodeEnv":"development","strictStrings":true}\n',
  );
  writeFileSync(join(desktop, "src/a.ts"), "");
  // Make dist newer than the source: not stale by default.
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(desktop, "src/a.ts"), old, old);
  utimesSync(join(desktop, "src"), old, old);
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  const marker = join(tmp, "build-ran");
  const buildScript = script(
    join(tmp, "build.cjs"),
    opts.build ??
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ git: Object.keys(process.env).filter((k) => k.startsWith("GIT_")), r: process.env.ELECTRON_RUN_AS_NODE ?? null }));`,
  );
  const electron = script(
    join(tmp, "electron"),
    opts.electronBody ??
      // written in one step, so a test never reads it half written (#164)
      `${markerCode(appEnv(), 'JSON.stringify({ pid: process.pid, git: Object.keys(process.env).filter((k) => k.startsWith("GIT_")), r: process.env.ELECTRON_RUN_AS_NODE ?? null, args: process.argv.slice(2) })')} setTimeout(() => {}, 30000);`,
  );
  const dialogLog = join(tmp, "dialogs");
  for (const tool of opts.tools ?? []) {
    script(
      join(bin, tool),
      `require("node:fs").appendFileSync(${JSON.stringify(dialogLog)}, ${JSON.stringify(tool)} + " " + JSON.stringify(process.argv.slice(2)) + "\\n");`,
    );
  }
  const log = join(tmp, "state/launcher.log");
  return { desktop, electron, buildScript, marker, bin, dialogLog, log };
}

/** Where the fake Electron writes what it saw (its pid, env and arguments). */
const appEnv = () => join(tmp, "electron-env");
type AppSeen = { pid: number; git: string[]; r: string | null; args: string[] };
/**
 * What the fake Electron saw, once it has said (it may start after the launcher's startup
 * window on a loaded machine; the launcher only waits to see it fail).
 */
const appSeen = () => waitForMarker(appEnv(), jsonMarker<AppSeen>);

/**
 * The launcher's startup window for a run whose app fails: long, since the launcher reports the
 * failure the moment the app exits, and a short window would miss an app slow to start (#164).
 */
const FAILING_STARTUP_MS = "15000";

function run(f: ReturnType<typeof fixture>, extra: string[] = [], startupMs = "1500") {
  return spawnSync(
    process.execPath,
    [
      launcher,
      "--desktop",
      f.desktop,
      "--electron",
      f.electron,
      "--log",
      f.log,
      "--build",
      f.buildScript,
      "--startup-ms",
      startupMs,
      ...extra,
    ],
    {
      encoding: "utf8",
      timeout: 30_000,
      env: { PATH: f.bin, ELECTRON_RUN_AS_NODE: "1", GIT_DIR: "/nonexistent" },
    },
  );
}

const dialogs = (f: ReturnType<typeof fixture>) =>
  existsSync(f.dialogLog) ? readFileSync(f.dialogLog, "utf8") : "";

// Only the Linux menu entry starts it (install-dev-launcher.mjs refuses elsewhere), and its fakes
// are shebang scripts, which Windows cannot run.
// A fake app slow to start on a loaded machine waits on its marker (waitForMarker), not on a time.
describe.runIf(process.platform === "linux")(
  "dev menu launcher (launch-dev.mjs)",
  { timeout: 40_000 },
  () => {
    it("rebuilds when a source is newer than dist/main.cjs", () => {
      const f = fixture();
      const fresh = new Date(Date.now() + 5_000);
      utimesSync(join(f.desktop, "src/a.ts"), fresh, fresh);
      run(f);
      expect(existsSync(f.marker)).toBe(true);
    });

    it("strips GIT_* from the build and the app, and ELECTRON_RUN_AS_NODE from the app only", async () => {
      const f = fixture();
      const fresh = new Date(Date.now() + 5_000);
      utimesSync(join(f.desktop, "src/a.ts"), fresh, fresh);
      run(f);
      const build = JSON.parse(readFileSync(f.marker, "utf8"));
      expect(build.git).toEqual([]);
      expect(build.r).toBe("1"); // the build runs as Node under Electron
      const app = await appSeen();
      expect(app.git).toEqual([]);
      expect(app.r).toBeNull();
      process.kill(app.pid);
    });

    it("rebuilds when npm run package left a production build in dist (#75)", () => {
      const f = fixture();
      writeFileSync(
        join(f.desktop, "dist/build-mode.json"),
        '{"nodeEnv":"production","strictStrings":false}\n',
      );
      run(f);
      expect(existsSync(f.marker)).toBe(true);
    });

    it("does not rebuild when dist is current", () => {
      const f = fixture();
      run(f);
      expect(existsSync(f.marker)).toBe(false);
    });

    it("appends a timestamped header to the log and keeps only the last 256 KB", () => {
      const f = fixture();
      mkdirSync(join(tmp, "state"));
      writeFileSync(f.log, `${"x".repeat(400 * 1024)}\nOLD-TAIL\n`);
      run(f);
      const text = readFileSync(f.log, "utf8");
      expect(text.length).toBeLessThan(260 * 1024);
      expect(text).toContain("OLD-TAIL");
      expect(text).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    });

    it("a build that fails shows a kdialog error naming the log, and exits 1", () => {
      const f = fixture({
        tools: ["kdialog"],
        build: `console.log("boom-output"); process.exit(3);`,
      });
      const fresh = new Date(Date.now() + 5_000);
      utimesSync(join(f.desktop, "src/a.ts"), fresh, fresh);
      const r = run(f);
      expect(r.status).toBe(1);
      expect(dialogs(f)).toContain(`kdialog ["--error","${TEXT_BUILD}${f.log}."]`);
      expect(readFileSync(f.log, "utf8")).toContain("boom-output");
      expect(existsSync(appEnv())).toBe(false);
    });

    it("a build a test run refuses starts the existing build when it is in the launcher's mode", async () => {
      const f = fixture({ tools: ["kdialog"], build: `process.exit(${IN_USE});` });
      const fresh = new Date(Date.now() + 5_000);
      utimesSync(join(f.desktop, "src/a.ts"), fresh, fresh);
      const r = run(f);
      expect(r.status).toBe(0);
      expect(dialogs(f)).toBe("");
      const app = await appSeen();
      process.kill(app.pid);
      expect(readFileSync(f.log, "utf8")).toContain("a test run is using this build");
    });

    it("a build a test run refuses, with no usable build, says so in plain words (not 'couldn't build')", () => {
      const f = fixture({ tools: ["kdialog"], build: `process.exit(${IN_USE});` });
      // a package build is the wrong mode for the launcher, so it can't be started instead
      writeFileSync(join(f.desktop, "dist/build-mode.json"), '{"nodeEnv":"production"}\n');
      const r = run(f);
      expect(r.status).toBe(1);
      expect(dialogs(f)).toContain(`kdialog ["--error","${TEXT_IN_USE}"]`);
      expect(existsSync(appEnv())).toBe(false);
    });

    it("an app that exits non-zero at startup shows an error naming the log", () => {
      const f = fixture({
        tools: ["kdialog"],
        electronBody: `console.error("bad-startup"); process.exit(2);`,
      });
      const r = run(f, [], FAILING_STARTUP_MS);
      expect(r.status).toBe(1);
      expect(dialogs(f)).toContain(`kdialog ["--error","${TEXT_START}${f.log}."]`);
      expect(readFileSync(f.log, "utf8")).toContain("bad-startup");
    });

    it("falls back to zenity, then notify-send, when kdialog is missing", () => {
      const failing = { electronBody: "process.exit(2);" };
      const z = fixture({ ...failing, tools: ["zenity", "notify-send"] });
      run(z, [], FAILING_STARTUP_MS);
      expect(dialogs(z)).toContain(`zenity ["--error","--text","${TEXT_START}${z.log}."]`);
      expect(dialogs(z)).not.toContain("notify-send");
      rmSync(tmp, { recursive: true, force: true });
      mkdirSync(tmp);
      const n = fixture({ ...failing, tools: ["notify-send"] });
      run(n, [], FAILING_STARTUP_MS);
      expect(dialogs(n)).toContain("notify-send");
      expect(dialogs(n)).toContain(`${TEXT_START}${n.log}.`);
    });

    it("with no dialog tool the failure is still in the log and the exit code is non-zero", () => {
      const f = fixture({ electronBody: "process.exit(2);" });
      const r = run(f, [], FAILING_STARTUP_MS);
      expect(r.status).toBe(1);
      expect(readFileSync(f.log, "utf8")).toContain("couldn't start");
    });

    it("a clean start shows no dialog and leaves the app running without ELECTRON_RUN_AS_NODE", async () => {
      const f = fixture({ tools: ["kdialog"] });
      const r = run(f);
      expect(r.status).toBe(0);
      expect(dialogs(f)).toBe("");
      const seen = await appSeen();
      expect(seen.r).toBeNull();
      expect(seen.args[0]).toBe(join(f.desktop, "dist/main.cjs"));
      // the fake app sleeps 30 s: kill it so the test leaves nothing behind
      process.kill(seen.pid);
    });
  },
);
