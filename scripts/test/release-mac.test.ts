// The Mac file is added to a release after it is published (.github/workflows/release-mac.yml):
// the release never waits for a Mac, and only a file that was installed and started is added.
// The scripts run for real with npm and gh stubbed; smoke-mac.sh runs on a tiny app,
// with hdiutil stubbed (a real disk image takes seconds to make and mount).
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };
const root = join(import.meta.dirname, "../..");

interface Step {
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  "runs-on": string;
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  concurrency?: Record<string, unknown>;
  "continue-on-error"?: boolean;
  steps: Step[];
}
interface Workflow {
  on: Record<string, { inputs?: Record<string, { required?: boolean }> }>;
  permissions?: Record<string, string>;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}
const load = (name: string) =>
  yaml.load(readFileSync(join(root, ".github/workflows", name), "utf8")) as Workflow;
const mac = load("release-mac.yml");
const jobOf = (w: Workflow, name: string): Job => {
  const j = w.jobs[name];
  if (!j) throw new Error(`no job "${name}"`);
  return j;
};
const build = jobOf(mac, "build");
const upload = jobOf(mac, "upload");
const runs = (j: Job) => j.steps.map((s) => s.run ?? "").join("\n");
const expr = (e: string) => `$${"{{"} ${e} }}`;

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-release-mac-"));
  dirs.push(d);
  return d;
};

describe("release.yml starts the Mac build", () => {
  const start = jobOf(load("release.yml"), "start-mac");
  it("only after publishing, for the published version, and never fails the release", () => {
    expect(start.needs).toEqual(["draft", "publish"]);
    expect(start["continue-on-error"]).toBe(true);
    expect(start["runs-on"]).toBe("ubuntu-latest");
    expect(start.permissions).toEqual({ actions: "write" });
    expect(runs(start)).toBe(
      'gh workflow run release-mac.yml --ref main --raw-field "tag=v$VERSION"',
    );
    // No release job waits for it.
    for (const j of Object.values(load("release.yml").jobs)) {
      expect([j.needs ?? []].flat()).not.toContain("start-mac");
    }
  });
});

describe("release-mac.yml", () => {
  it("runs only when started, with an optional tag (none is the dry run)", () => {
    expect(Object.keys(mac.on)).toEqual(["workflow_dispatch"]);
    expect(Object.keys(mac.on.workflow_dispatch?.inputs ?? {})).toEqual(["tag"]);
    expect(mac.on.workflow_dispatch?.inputs?.tag?.required).toBe(false);
  });

  it("builds and smoke-tests on a Mac with read-only access and no token in any step", () => {
    expect(mac.permissions).toEqual({});
    expect(build["runs-on"]).toBe("macos-latest");
    expect(build.permissions).toEqual({ contents: "read" });
    for (const s of build.steps) expect(Object.keys(s.env ?? {})).not.toContain("GH_TOKEN");
    const at = (what: string) =>
      build.steps.findIndex((s) => `${s.run ?? ""}${s.uses ?? ""}`.includes(what));
    expect(at("build-mac.sh")).toBeGreaterThan(-1);
    expect(at("smoke-mac.sh")).toBeGreaterThan(at("build-mac.sh"));
    expect(at("actions/upload-artifact@")).toBeGreaterThan(at("smoke-mac.sh"));
  });

  it("uploads in a job of its own, only with a tag, only after the smoke test", () => {
    expect(upload.needs).toBe("build");
    expect(upload.if).toBe("inputs.tag != ''");
    expect(upload["runs-on"]).toBe("ubuntu-latest");
    expect(upload.permissions).toEqual({ contents: "write" });
    expect(runs(upload)).toContain("scripts/package/upload-mac.sh");
    // Nothing in the workflow keeps the next release's Mac build waiting: only uploads to the
    // same release take turns.
    expect(mac.concurrency).toBeUndefined();
    expect(build.concurrency).toBeUndefined();
    expect(upload.concurrency).toEqual({
      group: `release-mac-upload-${expr("inputs.tag")}`,
      "cancel-in-progress": false,
    });
    const up = build.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    const down = upload.steps.find((s) => s.uses?.startsWith("actions/download-artifact@"));
    expect(down?.with?.name).toBe(up?.with?.name);
  });

  it("keeps the release workflow's script rules", () => {
    const ci = Object.values(load("release.yml").jobs).flatMap((j) => j.steps);
    const pinned = new Set(ci.map((s) => s.uses));
    for (const s of [...build.steps, ...upload.steps]) {
      expect(s.run ?? "").not.toMatch(/\$\{\{/);
      if (s.uses) expect(pinned, s.uses).toContain(s.uses);
      if (s.uses?.startsWith("actions/checkout@")) {
        expect(s.with?.["persist-credentials"]).toBe(false);
      }
    }
  });
});

/** Runs a script with `stub` functions defined first. */
const withStub = (stub: string, script: string, args: string[], cwd: string) =>
  spawnSync(
    "bash",
    ["-c", `${stub}\nscript="$1"; shift; . "$script"`, "bash", join(root, script), ...args],
    {
      cwd,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: cwd,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );

describe("build-mac.sh", () => {
  /** v0.1.0, v0.2.0 and v0.3.0 on a commit each, checked out at `at`. */
  const repo = (at: string) => {
    const dir = tmp();
    const git = (...a: string[]) => {
      const id = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null"];
      const r = spawnSync("git", [...id, ...a], { cwd: dir, encoding: "utf8" });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout.trim();
    };
    git("init", "-q");
    for (const t of ["v0.1.0", "v0.2.0", "v0.3.0"]) {
      git("commit", "-q", "--allow-empty", "-m", t);
      git("tag", t);
    }
    git("checkout", "-q", "--detach", at);
    return { dir, git };
  };
  const npm = 'npm() { echo "npm $*"; }';

  it("builds a release as its own version, from the tags it was released with", () => {
    // v0.3.0 can be out before the Mac build of v0.2.0 gets a machine.
    const { dir, git } = repo("v0.2.0");
    const r = withStub(npm, "scripts/package/build-mac.sh", ["v0.2.0", "7"], dir);
    expect(r.stderr).toBe("");
    expect(r.stdout.trim()).toBe("npm run package -- --release --version 0.2.0");
    expect(git("tag")).toBe("v0.1.0");
  });

  it("builds a numbered build, and leaves the tags alone, without a tag", () => {
    const { dir, git } = repo("v0.3.0");
    const r = withStub(npm, "scripts/package/build-mac.sh", ["", "7"], dir);
    expect(r.stdout.trim()).toBe("npm run package -- --run 7");
    expect(git("tag").split("\n")).toHaveLength(3);
  });

  it("refuses a checkout that is not the release's commit, and a name that is no release tag", () => {
    const { dir } = repo("v0.3.0");
    for (const tag of ["v0.2.0", "v9.9.9", "main", "v0.3.0; echo hi", "--help", "v0.3.0\nx"]) {
      const r = withStub(npm, "scripts/package/build-mac.sh", [tag, "7"], dir);
      expect(r.status, tag).not.toBe(0);
      expect(r.stdout, tag).not.toContain("npm");
    }
  });
});

describe("upload-mac.sh", () => {
  const file = "Kinetic-0.2.0-mac-arm64.dmg";
  const run = (tag: string, name: string, isDraft: string) => {
    const dir = tmp();
    writeFileSync(join(dir, name), "x");
    const gh = `gh() {
  if [ "$2" = view ]; then ${isDraft === "error" ? "return 1" : `echo ${isDraft}; return`}; fi
  echo "gh $*"
}`;
    return withStub(gh, "scripts/package/upload-mac.sh", [tag, "."], dir);
  };

  it("adds the one Mac file to the published release (again, when rerun)", () => {
    const r = run("v0.2.0", file, "false");
    expect(r.stderr).toBe("");
    // --clobber replaces only an asset of the same name, so no other file can be touched.
    expect(r.stdout.trim()).toBe(`gh release upload v0.2.0 ./${file} --clobber`);
  });

  it("uploads nothing to a draft, when GitHub can't say, for another version or a bad tag", () => {
    const cases: [string, string, string][] = [
      ["v0.2.0", file, "true"],
      ["v0.2.0", file, "error"],
      ["v0.2.0", "Kinetic-0.3.0-mac-arm64.dmg", "false"],
      ["v0.2.0", "latest.yml", "false"],
      ["v0.2.0 --help", file, "false"],
      ["", file, "false"],
    ];
    for (const c of cases) {
      const r = run(...c);
      expect(r.status, c.join()).not.toBe(0);
      expect(r.stdout, c.join()).not.toContain("gh release upload");
    }
  });
});

describe.runIf(process.platform === "darwin")("smoke-mac.sh", () => {
  /** A folder standing in for the 0.2.0 disk image: a tiny Kinetic.app of `version`, signed ad hoc. */
  const image = (o: { version?: string; exportCode?: number; breakSeal?: boolean } = {}) => {
    const dir = tmp();
    const dmg = join(dir, "Kinetic-0.2.0-mac-arm64.dmg");
    const contents = join(dmg, "Kinetic.app/Contents");
    mkdirSync(join(contents, "MacOS"), { recursive: true });
    mkdirSync(join(contents, "Resources"));
    const licences = "LICENSE THIRD_PARTY_NOTICES.md LICENSE.electron.txt LICENSES.chromium.html";
    for (const f of licences.split(" ")) writeFileSync(join(contents, "Resources", f), "x");
    writeFileSync(
      join(contents, "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Kinetic</string>
<key>CFBundleIdentifier</key><string>test.kinetic</string>
<key>CFBundleShortVersionString</key><string>${o.version ?? "0.2.0"}</string>
</dict></plist>`,
    );
    const exe = join(contents, "MacOS/Kinetic");
    writeFileSync(
      exe,
      `#!/bin/bash
if [ "$1" = export ]; then echo x >"$4"; echo '{"type":"done","ok":true}'; exit ${o.exportCode ?? 0}; fi
printf '{"smoke":"ok","sandbox":true,"userData":"%s","settingsWindow":"opened"}\\n' "$KINETIC_USER_DATA"
`,
    );
    chmodSync(exe, 0o755);
    const signed = spawnSync("codesign", ["--sign", "-", join(dmg, "Kinetic.app")], {
      encoding: "utf8",
    });
    if (signed.status !== 0) throw new Error(signed.stderr);
    if (o.breakSeal) writeFileSync(join(contents, "Resources/LICENSE"), "changed");
    return dir;
  };
  /** attach copies the folder to the mount point; detach empties it. */
  const hdiutil = `#!/bin/bash
for last; do :; done
if [ "$1" = detach ]; then rm -rf "\${last:?}"/*; exit; fi
while [ "$1" != -mountpoint ]; do shift; done
cp -R "$last/." "$2"
`;
  const smoke = (dir: string) => {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin/hdiutil"), hdiutil, { mode: 0o755 });
    return spawnSync("bash", [join(root, "scripts/package/smoke-mac.sh"), dir], {
      encoding: "utf8",
      env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, HOME: dir, TMPDIR: dir },
    });
  };

  it("copies the app out of the image, starts it and exports with it", () => {
    const r = smoke(image());
    expect(r.stderr).not.toContain("FAIL");
    expect(r.stdout).toContain("export written");
    expect(r.status).toBe(0);
  });

  it("fails for another version, a broken signature, a failed export and no image", () => {
    const wrong = smoke(image({ version: "0.1.0" }));
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('"0.1.0", expected "0.2.0"');
    expect(smoke(image({ breakSeal: true })).status).not.toBe(0);
    const failed = smoke(image({ exportCode: 70 }));
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("export exited 70");
    expect(smoke(tmp()).status).toBe(1);
  });
});
