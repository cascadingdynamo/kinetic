// The release workflow's shape: draft -> package -> smoke -> publish, never a hand-made tag, and
// PR CI never packages (the owner's Actions minutes). Parses the YAML; it cannot run the jobs, but
// it runs the smoke job's launch lines with smoke.sh stubbed out to check the per-OS sandbox.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };

interface Step {
  name?: string;
  run?: string;
  uses?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  shell?: string;
}
interface Job {
  "runs-on": string;
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  strategy?: { matrix?: { os?: string[] } };
  outputs?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

const root = join(import.meta.dirname, "../..");
const load = (name: string) =>
  yaml.load(readFileSync(join(root, ".github/workflows", name), "utf8")) as Workflow;
const release = load("release.yml");
/** The composite action both package jobs build with. */
const buildAction = yaml.load(
  readFileSync(join(root, ".github/actions/build-packages/action.yml"), "utf8"),
) as { inputs?: Record<string, unknown>; runs: { using: string; steps: Step[] } };
const BUILD_ACTION = "./.github/actions/build-packages";
const job = (name: string): Job => {
  const j = release.jobs[name];
  if (!j) throw new Error(`release.yml has no job "${name}"`);
  return j;
};
const jobs = {
  draft: job("draft"),
  package: job("package"),
  smoke: job("smoke"),
  publish: job("publish"),
  dryRun: job("package-dry-run"),
};
const needs = (j: Job) => (j.needs === undefined ? [] : ([] as string[]).concat(j.needs));
const allSteps = [
  ...Object.values(release.jobs).flatMap((j) => j.steps),
  ...buildAction.runs.steps,
];
const runOf = (steps: Step[]) => steps.map((s) => s.run ?? "").join("\n");
const text = (s: Step) => `${s.run ?? ""}\n${JSON.stringify(s.with ?? {})}`;
/** Lines that run a gh release subcommand, anywhere in the job. */
const touchesRelease = (j: Job) =>
  j.steps.some((s) => /\bgh\s+release\b|\bgh\s+api\b/.test(s.run ?? ""));

describe("release workflow", () => {
  it("runs on pushes to main and by hand (the dry run)", () => {
    expect(Object.keys(release.on).sort()).toEqual(["push", "workflow_dispatch"]);
    expect(release.on.push).toEqual({ branches: ["main"] });
  });

  it("orders the jobs draft -> package -> smoke -> publish", () => {
    expect(Object.keys(release.jobs).sort()).toEqual([
      "draft",
      "package",
      "package-dry-run",
      "publish",
      "smoke",
    ]);
    expect(needs(jobs.draft)).toEqual([]);
    expect(needs(jobs.dryRun)).toEqual([]);
    expect(needs(jobs.package)).toEqual(["draft"]);
    expect(needs(jobs.smoke)).toEqual(expect.arrayContaining(["draft", "package"]));
    expect(needs(jobs.publish)).toEqual(expect.arrayContaining(["draft", "smoke"]));
  });

  it("never makes or pushes a tag itself", () => {
    for (const s of allSteps) {
      expect(text(s)).not.toMatch(/\bgit\s+tag\b/);
      expect(text(s)).not.toMatch(/\bgit\s+push\b/);
    }
  });

  it("deletes a leftover draft before creating the draft", () => {
    const run = jobs.draft.steps.map((s) => s.run ?? "").join("\n");
    const del = run.search(/gh release delete/);
    const create = run.search(/gh release create/);
    expect(del).toBeGreaterThan(-1);
    expect(create).toBeGreaterThan(del);
    expect(run).toMatch(/gh release create "v\$VERSION" --draft --target "\$GITHUB_SHA"/);
    // A published release is never deleted: the delete is guarded by isDraft.
    expect(run).toMatch(/isDraft/);
  });

  it("deletes a leftover tag only once no published release uses it", () => {
    const run = runOf(jobs.draft.steps);
    const published = run.search(
      /if \[ "\$STATE" = published \]; then[^\n]*\n[^\n]*already released[^\n]*\n[^\n]*\n\s*exit 0/,
    );
    const del = run.indexOf('gh api -X DELETE "repos/$GH_REPO/git/refs/tags/$TAG"');
    const create = run.search(/gh release create/);
    expect(published).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(published);
    expect(create).toBeGreaterThan(del);
  });

  it("on a manual run only the dry run builds, with read-only access", () => {
    for (const name of ["draft", "package", "smoke", "publish"]) {
      expect(job(name).if ?? "", name).toContain("github.event_name == 'push'");
      expect(job(name).if ?? "", name).not.toContain("workflow_dispatch");
    }
    expect(jobs.dryRun.if).toBe("github.event_name == 'workflow_dispatch'");
    expect(jobs.dryRun.permissions).toEqual({ contents: "read" });
    expect(touchesRelease(jobs.dryRun)).toBe(false);
    for (const s of jobs.dryRun.steps) expect(Object.keys(s.env ?? {})).not.toContain("GH_TOKEN");
    const artifact = jobs.dryRun.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(artifact?.with?.["if-no-files-found"]).toBe("error");
    expect(Number(artifact?.with?.["retention-days"])).toBeLessThanOrEqual(3);
    expect(String(artifact?.with?.path)).toContain("latest*.yml");
    // The dry run builds exactly what a release builds.
    expect(jobs.dryRun.steps.some((s) => s.uses === BUILD_ACTION)).toBe(true);
    expect(jobs.package.steps.some((s) => s.uses === BUILD_ACTION)).toBe(true);
  });

  it("only the package job builds a release; the dry run is a build numbered by the run", () => {
    // GitHub expressions, written without "${" so the linter does not read them as templates.
    const expr = (e: string) => `$${"{{"} ${e} }}`;
    const withOf = (j: Job) => j.steps.find((s) => s.uses === BUILD_ACTION)?.with;
    expect(withOf(jobs.package)).toEqual({
      kind: "release",
      version: expr("needs.draft.outputs.version"),
    });
    expect(withOf(jobs.dryRun)).toEqual({ kind: "build", run: expr("github.run_number") });
    for (const [name, j] of Object.entries(release.jobs)) {
      if (name === "package" || name === "package-dry-run") continue;
      expect(
        j.steps.some((s) => s.uses === BUILD_ACTION),
        name,
      ).toBe(false);
    }
    expect((buildAction.inputs?.kind as { required?: boolean } | undefined)?.required).toBe(true);
  });

  it("the build action passes the kind to npm run package and to verify", () => {
    const steps = buildAction.runs.steps.filter((s) =>
      /npm run package|scripts\/package\/verify\.mjs/.test(s.run ?? ""),
    );
    expect(steps.length).toBeGreaterThan(0);
    const runSteps = (env: Record<string, string>) => {
      const stub = 'npm() { echo "npm $*"; }\nnode() { echo "node $*"; }\n';
      const out: string[] = [];
      for (const s of steps) {
        const r = spawnSync("bash", ["-c", stub + (s.run ?? "")], {
          encoding: "utf8",
          env: { PATH: process.env.PATH, KIND: "", VERSION: "", RUN: "", ...env },
        });
        if (r.status !== 0) return { ok: false, out };
        out.push(...r.stdout.trim().split("\n"));
      }
      return { ok: true, out };
    };
    expect(runSteps({ KIND: "release", VERSION: "0.6.0" })).toEqual({
      ok: true,
      out: [
        "npm run package -- --release --version 0.6.0",
        "node scripts/package/verify.mjs apps/desktop/release/out --kind release",
      ],
    });
    expect(runSteps({ KIND: "build", RUN: "42" })).toEqual({
      ok: true,
      out: [
        "npm run package -- --run 42",
        "node scripts/package/verify.mjs apps/desktop/release/out --kind build",
      ],
    });
    // A release needs its version, a build its run number, and no other kind exists.
    expect(runSteps({ KIND: "release" }).ok).toBe(false);
    expect(runSteps({ KIND: "build" }).ok).toBe(false);
    expect(runSteps({ KIND: "dev", RUN: "1" }).ok).toBe(false);
  });

  it("smoke-tests on exactly Ubuntu 22.04 and 24.04 without loosening AppArmor", () => {
    expect(jobs.smoke.strategy?.matrix?.os).toEqual(["ubuntu-22.04", "ubuntu-24.04"]);
    for (const s of jobs.smoke.steps) {
      expect(text(s)).not.toContain("apparmor_restrict_unprivileged_userns");
    }
    const run = jobs.smoke.steps.map((s) => s.run ?? "").join("\n");
    expect(run).toContain("scripts/package/smoke.sh");
  });

  it("builds on Ubuntu 24.04 with wine, verifies, then uploads", () => {
    expect(jobs.package["runs-on"]).toBe("ubuntu-24.04");
    expect(jobs.dryRun["runs-on"]).toBe("ubuntu-24.04");
    expect(buildAction.runs.using).toBe("composite");
    const run = runOf(buildAction.runs.steps);
    const order = ["wine", "npm ci", "npm run package", "scripts/package/verify.mjs"];
    const at = order.map((w) => run.indexOf(w));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const build = jobs.package.steps.findIndex((s) => s.uses === BUILD_ACTION);
    const upload = jobs.package.steps.findIndex((s) => /gh release upload/.test(s.run ?? ""));
    expect(build).toBeGreaterThan(-1);
    expect(upload).toBeGreaterThan(build);
  });

  it("uploads the update metadata as required files, not when present", () => {
    const upload = jobs.package.steps.find((s) => /gh release upload/.test(s.run ?? ""))?.run ?? "";
    expect(upload).toContain('"$OUT/latest.yml"');
    expect(upload).toContain('"$OUT/latest-linux.yml"');
    expect(upload).not.toMatch(/\[ -f /);
  });

  it("expects the sandbox on everywhere except the AppImage on 24.04", () => {
    const launches = (os: string) => {
      const out: string[] = [];
      for (const s of jobs.smoke.steps.filter((s) => s.run?.includes("scripts/package/smoke.sh"))) {
        const stub = 'smoke() { printf "%s|%s\\n" "$SMOKE_SANDBOX_HINT" "$*"; }\n';
        const script = stub + (s.run ?? "").replaceAll("bash scripts/package/smoke.sh", "smoke");
        const r = spawnSync("bash", ["-c", script], {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            MATRIX_OS: os,
            VERSION: "1.2.3",
            RUNNER_TEMP: "/rt",
            SMOKE_SANDBOX_HINT: "",
          },
        });
        expect(r.status, r.stderr).toBe(0);
        out.push(...r.stdout.trim().split("\n"));
      }
      return out;
    };
    const appImage = "/rt/pkg/Kinetic-1.2.3-linux-x64.AppImage";
    const on22 = launches("ubuntu-22.04");
    expect(on22).toHaveLength(2);
    expect(on22.join("\n")).toMatch(/^\|--sandbox true -- kinetic$/m);
    expect(on22.join("\n")).toContain(`|--sandbox true -- ${appImage}`);
    const on24 = launches("ubuntu-24.04");
    expect(on24.join("\n")).toMatch(/^\|--sandbox true -- kinetic$/m);
    const app24 = on24.find((l) => l.endsWith(appImage)) ?? "";
    expect(app24).toContain(`|--sandbox false -- ${appImage}`);
    // If GitHub's image stops restricting user namespaces, the failure says so.
    const hint = app24.split("|")[0] ?? "";
    expect(hint).toMatch(/unprivileged user namespaces/);
    expect(hint).toMatch(/AppArmor/);
    expect(hint).toMatch(/draft.*unpublished/);
  });

  it("keeps the default success gate: no always(), failure() or cancelled()", () => {
    for (const [name, j] of Object.entries(release.jobs)) {
      expect(j.if ?? "", name).not.toMatch(/always\(\)|failure\(\)|cancelled\(\)/);
    }
  });

  it("publishes the draft only after the smoke jobs", () => {
    const run = jobs.publish.steps.map((s) => s.run ?? "").join("\n");
    expect(run).toMatch(/gh release edit "v\$VERSION" --draft=false --latest/);
  });

  it("gives write access only to jobs that touch releases", () => {
    expect(release.permissions).toEqual({});
    for (const [name, j] of Object.entries(release.jobs)) {
      const write = Object.entries(j.permissions ?? {}).filter(([, v]) => v === "write");
      for (const [scope] of write) expect(scope, name).toBe("contents");
      if (write.length > 0) expect(touchesRelease(j), name).toBe(true);
    }
  });

  it("lets set -e see every failing command substitution", () => {
    // `[ "$(cmd)" = x ]`, `local v="$(cmd)"` or `echo "$(cmd)"` ignore cmd's exit status. Assign
    // first (`v="$(cmd)"`), or test it in an `if v="$(cmd)"; then`.
    const scripts = [
      ...allSteps
        .filter((s) => s.run)
        .map((s) => ({ name: s.name ?? s.run ?? "", run: s.run ?? "" })),
      { name: "smoke.sh", run: readFileSync(join(root, "scripts/package/smoke.sh"), "utf8") },
    ];
    for (const { name, run } of scripts) {
      for (const line of run.split("\n")) {
        if (!line.includes("$(") || /^\s*#/.test(line)) continue;
        expect(line, name).toMatch(/^\s*(if\s+)?[A-Za-z_]\w*="?\$\(/);
      }
    }
  });

  it("runs every multi-line script with set -euo pipefail", () => {
    const scripts = allSteps.filter((s) => (s.run ?? "").trim().includes("\n"));
    for (const s of scripts)
      expect((s.run ?? "").trimStart(), s.name).toMatch(/^set -euo pipefail\n/);
  });

  it("never puts expressions straight into a shell script", () => {
    for (const s of allSteps) expect(s.run ?? "", s.name).not.toMatch(/\$\{\{/);
  });

  it("does not leave the token in the checkout", () => {
    for (const s of allSteps.filter((s) => s.uses?.startsWith("actions/checkout@"))) {
      expect(s.with?.["persist-credentials"]).toBe(false);
    }
  });

  it("pins actions to the major versions ci.yml uses", () => {
    const ci = load("ci.yml");
    const majors = new Map<string, string>();
    for (const s of Object.values(ci.jobs).flatMap((j) => j.steps)) {
      if (s.uses) majors.set(s.uses.split("@")[0] ?? "", s.uses);
    }
    for (const s of allSteps.filter((s) => s.uses && !s.uses.startsWith("./"))) {
      const name = s.uses?.split("@")[0] ?? "";
      expect(majors.get(name), s.uses).toBe(s.uses);
    }
  });
});

describe("PR workflows never package", () => {
  it("ci.yml keeps its triggers", () => {
    expect(load("ci.yml").on).toEqual({ push: { branches: ["main"] }, pull_request: null });
  });

  it("release-preview.yml keeps its triggers", () => {
    expect(load("release-preview.yml").on).toEqual({ pull_request: { branches: ["main"] } });
  });

  it("neither runs npm run package", () => {
    for (const name of ["ci.yml", "release-preview.yml"]) {
      const steps = Object.values(load(name).jobs).flatMap((j) => j.steps);
      for (const s of steps) expect(s.run ?? "").not.toContain("npm run package");
    }
  });
});
