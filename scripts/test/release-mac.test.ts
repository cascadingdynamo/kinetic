// The Mac file is added to a release after it is published (.github/workflows/release-mac.yml):
// the release never waits for a Mac, and only a file that was installed and started is added.
// The scripts run for real with npm and gh stubbed; smoke-mac.sh runs on a tiny app,
// with hdiutil stubbed (a real disk image takes seconds to make and mount).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asar, ENCODER, notices, STARTER_FONT_FILES } from "./fake-app.js";

const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };
const root = join(import.meta.dirname, "../..");

interface Step {
  id?: string;
  name?: string;
  run?: string;
  uses?: string;
  shell?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  if?: string;
  "continue-on-error"?: boolean;
}
interface Job {
  env?: Record<string, string>;
  outputs?: Record<string, string>;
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
const missing = jobOf(mac, "report-missing");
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

/** A bash child's environment: nothing of this process's git or GitHub variables. */
const cleanEnv = (home: string, extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH,
  HOME: home,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  ...extra,
});

/** Runs a job's only script with `stub` functions defined first. */
const runJob = (j: Job, stub: string, env: Record<string, string>) =>
  spawnSync("bash", ["-c", `${stub}\n${runs(j)}`], {
    encoding: "utf8",
    env: cleanEnv(tmp(), env),
  });

describe("release.yml starts the Mac build", () => {
  const start = jobOf(load("release.yml"), "start-mac");
  it("only after publishing, for the published version, and never fails the release", () => {
    expect(start.needs).toEqual(["draft", "publish"]);
    expect(start["continue-on-error"]).toBe(true);
    expect(start["runs-on"]).toBe("ubuntu-latest");
    expect(start.permissions).toEqual({ actions: "write" });
    expect(start.steps[0]?.env?.VERSION).toBe(expr("needs.draft.outputs.version"));
    // No release job waits for it.
    for (const j of Object.values(load("release.yml").jobs)) {
      expect([j.needs ?? []].flat()).not.toContain("start-mac");
    }
  });

  it("passes the tag on, and warns, naming it, when the Mac build can't be started", () => {
    const ok = runJob(start, 'gh() { echo "gh $*"; }', { VERSION: "1.2.3" });
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim()).toBe(
      "gh workflow run release-mac.yml --ref main --raw-field tag=v1.2.3",
    );
    const failed = runJob(start, "gh() { return 1; }", { VERSION: "1.2.3" });
    expect(failed.status).not.toBe(0);
    expect(failed.stdout).toMatch(/^::warning::.*v1\.2\.3.*release-mac\.yml/);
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
    // The smoke step runs exactly this, always, and its failure stops the job.
    const smoke = build.steps[at("smoke-mac.sh")];
    expect(smoke?.run).toBe("bash scripts/package/smoke-mac.sh apps/desktop/release/out");
    expect(smoke?.shell).toBeUndefined();
    for (const s of [build, ...build.steps]) {
      expect(s.if).toBeUndefined();
      expect(s["continue-on-error"]).toBeUndefined();
    }
    expect(at("build-mac.sh")).toBeGreaterThan(-1);
    expect(at("smoke-mac.sh")).toBeGreaterThan(at("build-mac.sh"));
    expect(at("actions/upload-artifact@")).toBeGreaterThan(at("smoke-mac.sh"));
    expect(at("observe mac ")).toBeGreaterThan(at("build-mac.sh"));
    expect(at("observe mac ")).toBeLessThan(at("smoke-mac.sh"));
    expect(at("observe macos ")).toBeGreaterThan(at("smoke-mac.sh"));
    expect(at("actions/upload-artifact@")).toBeGreaterThan(at("observe macos "));
    expect(build.outputs).toEqual({
      commit: expr("steps.source.outputs.commit"),
      mac: expr("steps.built.outputs.mac"),
      macos: expr("steps.tested.outputs.macos"),
    });
    for (const step of build.steps.filter((s) => s.run?.includes("observe "))) {
      expect(step.run).toContain(".evidence/scripts/package/release-evidence.mjs");
      expect(step.env?.TAG).toBe(expr("inputs.tag"));
      expect(step.env?.COMMIT).toBe(expr("steps.source.outputs.commit"));
    }
  });

  it("uploads in a job of its own, only with a tag, only after the smoke test", () => {
    expect(upload.needs).toBe("build");
    expect(upload.if).toBe("inputs.tag != '' && github.ref == 'refs/heads/main'");
    expect(upload["runs-on"]).toBe("ubuntu-latest");
    expect(upload.permissions).toEqual({
      contents: "write",
      "id-token": "write",
      attestations: "write",
    });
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

  it("binds the upload to one release and attests only after checking its DMG", () => {
    const [claim, add, prepare, attest, finish] = upload.steps.slice(-5);
    expect(claim?.run).toContain("release-evidence.mjs claim mac");
    expect(add?.if).toBe("steps.claim.outputs.upload == 'true'");
    expect(add?.run).toContain("upload-mac.sh");
    expect(add?.env?.RELEASE_ID).toBe(expr("steps.claim.outputs.release"));
    expect(prepare?.run).toContain("release-evidence.mjs prepare mac");
    expect(attest?.uses).toBe("actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6");
    expect(attest?.with).toEqual({
      "subject-path": expr("steps.prepared.outputs.manifest"),
      "create-storage-record": false,
    });
    expect(finish?.run).toContain("release-evidence.mjs finish mac");
    expect(finish?.env?.BUNDLE).toBe(expr("steps.attest.outputs.bundle-path"));
    for (const step of [prepare, finish])
      expect(step?.env?.RELEASE_ID).toBe(expr("steps.claim.outputs.release"));
    for (const step of [claim, prepare, attest, finish]) {
      expect(step?.if).toBeUndefined();
      expect(step?.["continue-on-error"]).toBeUndefined();
    }
    expect(upload.env).toMatchObject({
      COMMIT: expr("needs.build.outputs.commit"),
      BUILD: expr("needs.build.outputs.mac"),
      MACOS: expr("needs.build.outputs.macos"),
      TAG: expr("inputs.tag"),
    });
    expect(
      Object.values(mac.jobs)
        .flatMap((j) => j.steps)
        .filter((s) => s.uses?.startsWith("actions/attest@")),
    ).toEqual([attest]);
  });

  it("builds the tag but never checks it out where the token can write", () => {
    const checkout = (j: Job) => j.steps.filter((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout(build).map((s) => s.with?.ref)).toEqual([
      expr("inputs.tag && format('refs/tags/{0}', inputs.tag) || github.ref"),
      expr("github.sha"),
    ]);
    expect(checkout(build)[1]?.with).toMatchObject({
      path: ".evidence",
      "persist-credentials": false,
    });
    expect(checkout(upload).map((s) => s.with)).toEqual([{ "persist-credentials": false }]);
    expect(checkout(missing)).toEqual([]);
  });

  it("can measure an older tagged build without a helper or an npm installation in the tag", () => {
    const dir = tmp();
    const checkout = build.steps.find((s) => s.with?.path === ".evidence");
    const sparse = String(checkout?.with?.["sparse-checkout"]).trim().split("\n");
    const paths = [
      "/scripts/is-main.mjs",
      "/scripts/package/",
      "/apps/desktop/electron-builder.config.cjs",
    ];
    expect(sparse).toEqual(paths);
    for (const p of paths) cpSync(join(root, p), join(dir, ".evidence", p), { recursive: true });
    const out = join(dir, "apps/desktop/release/out");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "Kinetic-1.2.3-mac-arm64.dmg"), "fake image");
    const output = join(dir, "observations");
    const env = cleanEnv(dir, { TAG: "v1.2.3", COMMIT: "a".repeat(40), GITHUB_OUTPUT: output });
    for (const id of ["built", "tested"]) {
      const step = build.steps.find((s) => s.id === id);
      const result = spawnSync("bash", ["-c", step?.run ?? "exit 1"], {
        cwd: dir,
        env,
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);
      const line = readFileSync(output, "utf8").trim().split("\n").at(-1);
      const job = id === "built" ? "mac" : "macos";
      expect(line).toMatch(new RegExp(`^${job}=`));
      const report = line?.slice(job.length + 1) ?? "";
      expect(JSON.parse(report)).toMatchObject({ job, tag: "v1.2.3", packages: [{ bytes: 10 }] });
      Object.assign(env, { BUILD: report });
    }
  });

  it("gives each script the typed tag itself, so an empty one stays a dry run", () => {
    for (const j of [build, upload, missing]) {
      const tags = j.steps
        .filter((s) => /\$\{?TAG/.test(s.run ?? ""))
        .map((s) => s.env?.TAG ?? j.env?.TAG);
      expect(tags).toEqual([expr("inputs.tag")]);
    }
  });

  describe("report-missing", () => {
    it("runs whenever a release ends up without its Mac file, and can only write issues", () => {
      expect(missing.needs).toEqual(["build", "upload"]);
      expect(missing.if).toBe("always() && inputs.tag != '' && needs.upload.result != 'success'");
      expect(missing["runs-on"]).toBe("ubuntu-latest");
      expect(missing.permissions).toEqual({ issues: "write" });
      expect(missing.steps[0]?.env?.OWNER).toBe(expr("github.repository_owner"));
    });

    const report = (tag: string, open: string[], list = 0) =>
      runJob(
        missing,
        `gh() {
  if [ "$2" = list ]; then printf '%s\\n' ${open.map((t) => `'${t}'`).join(" ")}; return ${list}; fi
  echo "gh $*"
}`,
        { TAG: tag, OWNER: "the-owner", RUN_URL: "https://github.com/o/r/actions/runs/7" },
      );
    const title = "Mac build failed for v1.2.3";

    it("opens an issue naming the tag, the run and how to start it again", () => {
      // another release's issue, even one whose tag starts the same, is not this one
      const r = report("v1.2.3", ["Mac build failed for v1.2.30", "Other"]);
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      // assigned, or GitHub tells nobody about it
      expect(r.stdout).toContain(`gh issue create --title ${title} --assignee the-owner --body`);
      expect(r.stdout).toContain("https://github.com/o/r/actions/runs/7");
      expect(r.stdout).toContain("gh workflow run release-mac.yml -f tag=v1.2.3");
      expect(r.stdout).toContain("rerun the failed upload job");
      expect(r.stdout).toContain("Kinetic-mac.sigstore.json");
    });

    it("opens no second issue for the tag, none for a typo, and none when it can't look", () => {
      expect(report("v1.2.3", ["Other", title]).stdout).not.toContain("issue create");
      const typo = report("v1.2.3 @someone", []);
      expect(typo.status).not.toBe(0);
      expect(typo.stdout).not.toContain("issue create");
      const broken = report("v1.2.3", [], 1);
      expect(broken.status).not.toBe(0);
      expect(broken.stdout).not.toContain("issue create");
    });
  });

  it("keeps the release workflow's script rules", () => {
    const ci = Object.values(load("release.yml").jobs).flatMap((j) => j.steps);
    const pinned = new Set(ci.map((s) => s.uses));
    // the upload job signs, so it pins commits: release-workflow.test.ts
    for (const s of upload.steps) if (s.uses) pinned.add(s.uses);
    for (const s of Object.values(mac.jobs).flatMap((j) => j.steps)) {
      expect(s.run ?? "").not.toMatch(/\$\{\{/);
      if (s.run?.trim().includes("\n")) expect(s.run).toMatch(/^set -euo pipefail\n/);
      if (s.uses) expect(pinned, s.uses).toContain(s.uses);
      if (s.uses?.startsWith("actions/checkout@")) {
        expect(s.with?.["persist-credentials"]).toBe(false);
      }
    }
  });
});

/** Runs a script with `stub` functions defined first. */
const withStub = (
  stub: string,
  script: string,
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
) =>
  spawnSync(
    "bash",
    ["-c", `${stub}\nscript="$1"; shift; . "$script"`, "bash", join(root, script), ...args],
    {
      cwd,
      encoding: "utf8",
      env: cleanEnv(cwd, env),
    },
  );

describe("build-mac.sh", () => {
  /** v0.1.0, v0.2.0 and v0.3.0 on a commit each, checked out at `at`. */
  const repo = (at: string) => {
    const dir = tmp();
    const git = (...a: string[]) => {
      const id = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null"];
      const r = spawnSync("git", [...id, ...a], {
        cwd: dir,
        encoding: "utf8",
        env: cleanEnv(dir),
      });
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
  const script = "scripts/package/build-mac.sh";
  const ci = { GITHUB_ACTIONS: "true" };

  it("builds a release as its own version, from the tags it was released with", () => {
    // v0.3.0 can be out before the Mac build of v0.2.0 gets a machine.
    const { dir, git } = repo("v0.2.0");
    const r = withStub(npm, script, ["v0.2.0", "7"], dir, ci);
    expect(r.stderr).toBe("");
    expect(r.stdout.trim()).toBe("npm run package -- --release --version 0.2.0");
    expect(git("tag")).toBe("v0.1.0");
  });

  it("builds a numbered build, and leaves the tags alone, without a tag", () => {
    const { dir, git } = repo("v0.3.0");
    const r = withStub(npm, script, ["", "7"], dir, ci);
    expect(r.stdout.trim()).toBe("npm run package -- --run 7");
    expect(git("tag").split("\n")).toHaveLength(3);
  });

  it("deletes no tag outside GitHub Actions: worktrees share theirs", () => {
    const { dir, git } = repo("v0.2.0");
    for (const env of [{}, { GITHUB_ACTIONS: "false" }]) {
      const r = withStub(npm, script, ["v0.2.0", "7"], dir, env);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("GitHub Actions");
      expect(r.stdout).toBe("");
      expect(git("tag").split("\n")).toHaveLength(3);
    }
  });

  it("refuses a checkout that is not the release's commit, and a name that is no release tag", () => {
    const { dir } = repo("v0.3.0");
    const bad = ["v0.2.0", "v9.9.9", "v", "main", "v0.3.0; echo hi", "--help"];
    // Windows cuts an argument to bash at a line break, so the script would see plain v0.3.0.
    if (process.platform !== "win32") bad.push("v0.3.0\nx");
    for (const tag of bad) {
      const r = withStub(npm, script, [tag, "7"], dir, ci);
      expect(r.status, tag).not.toBe(0);
      expect(r.stdout, tag).not.toContain("npm");
    }
  });
});

describe("upload-mac.sh", () => {
  const file = "Kinetic-0.2.0-mac-arm64.dmg";
  const run = (tag: string, name: string, published: string) => {
    const dir = tmp();
    // whatever else lands in the folder stays there
    for (const f of [name, "latest.yml", "Kinetic-0.1.0-mac-arm64.dmg"]) {
      writeFileSync(join(dir, f), "x");
    }
    const gh = `gh() {
  if [ "$2" = view ]; then ${published === "error" ? "return 1" : `echo ${published}; return`}; fi
  echo "gh $*"
}`;
    return withStub(gh, "scripts/package/upload-mac.sh", [tag, "."], dir, { RELEASE_ID: "27" });
  };

  it("adds the one Mac file without replacing an existing download", () => {
    const r = run("v0.2.0", file, "27");
    expect(r.stderr).toBe("");
    expect(r.stdout.trim()).toBe(`gh release upload v0.2.0 ./${file}`);
  });

  it("uploads nothing to a draft, when GitHub can't say, for another version or a bad tag", () => {
    const cases: [string, string, string][] = [
      ["v0.2.0", file, "draft"],
      ["v0.2.0", file, "28"],
      ["v0.2.0", file, "error"],
      ["v0.2.0", "Kinetic-0.3.0-mac-arm64.dmg", "27"],
      ["v0.2.0", "latest.yml", "27"],
      ["v0.2.0 --help", file, "27"],
      ["", file, "27"],
    ];
    for (const c of cases) {
      const r = run(...c);
      expect(r.status, c.join()).not.toBe(0);
      expect(r.stdout, c.join()).not.toContain("gh release upload");
    }
  });
});

describe.runIf(process.platform === "darwin")("smoke-mac.sh", () => {
  /** The licences every package carries, the New Project dialog's Example template, and the starter
      fonts with their licences. */
  const RESOURCES = [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "LICENSE.electron.txt",
    "LICENSES.chromium.html",
    "templates/example/project.json",
    ...STARTER_FONT_FILES,
  ];
  /** A folder standing in for the 0.2.0 disk image: a tiny Kinetic.app of `version`, signed ad hoc. */
  const image = (
    o: {
      version?: string;
      exportCode?: number;
      breakSeal?: boolean;
      without?: string;
      encoder?: string;
    } = {},
  ) => {
    const dir = tmp();
    const dmg = join(dir, "Kinetic-0.2.0-mac-arm64.dmg");
    const contents = join(dmg, "Kinetic.app/Contents");
    mkdirSync(join(contents, "MacOS"), { recursive: true });
    for (const f of RESOURCES) {
      mkdirSync(join(contents, "Resources", dirname(f)), { recursive: true });
      const body = f === "THIRD_PARTY_NOTICES.md" ? notices : "x";
      if (f !== o.without) writeFileSync(join(contents, "Resources", f), body);
    }
    const packed = asar(["dist/main.cjs"], o.encoder ? { [ENCODER]: o.encoder } : {});
    writeFileSync(join(contents, "Resources/app.asar"), packed);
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
if [ "$1" = mcp ]; then exec node ${JSON.stringify(join(root, "scripts/test/fake-mcp.mjs"))} "$@"; fi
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
  /** attach copies the folder to the mount point; detach empties it, but, as for an image macOS
      still looks at, only with -force. */
  const hdiutil = `#!/bin/bash
for last; do :; done
if [ "$1" = detach ]; then
  case " $* " in *" -force "*) ;; *) echo "Resource busy" >&2; exit 16 ;; esac
  rm -rf "\${last:?}"/*
  exit
fi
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

  it("copies the app out of the image, starts it, exports and uses the MCP server with it", () => {
    const r = smoke(image());
    expect(r.stderr).not.toContain("FAIL");
    expect(r.stdout).toContain("export written, mcp server used");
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

  it("fails for a sound encoder whose source isn't in the release", () => {
    const r = smoke(image({ encoder: "another" }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${ENCODER} is not the one of`);
  });

  // one loop checks them all: of the fonts, one of each folder is enough
  const samples = RESOURCES.filter((f) => !f.startsWith("fonts/") || f.startsWith("fonts/anton/"));
  it.each(samples)("fails for an app without %s", (without) => {
    const r = smoke(image({ without }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`no ${without} in the app`);
  });
});
