// The release workflow's shape: draft -> package -> smoke -> publish, never a hand-made tag, and
// PR CI never packages (the owner's Actions minutes). Parses the YAML; it cannot run the jobs, but
// it runs the smoke job's launch lines with smoke.sh stubbed out to check the per-OS sandbox.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as versionModule from "../package/version.mjs";

const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };

interface Step {
  "continue-on-error"?: boolean;
  id?: string;
  name?: string;
  run?: string;
  uses?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  shell?: string;
}
interface Job {
  env?: Record<string, string>;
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
const signingJobs = (w: Workflow) =>
  Object.values(w.jobs).filter((j) => j.permissions?.["id-token"] === "write");
/** The composite action both package jobs build with. */
const buildAction = yaml.load(
  readFileSync(join(root, ".github/actions/build-packages/action.yml"), "utf8"),
) as { inputs?: Record<string, unknown>; runs: { using: string; steps: Step[] } };
const BUILD_ACTION = "./.github/actions/build-packages";
/** The composite action both smoke jobs (release and dry run) test the Linux packages with. */
const smokeAction = yaml.load(
  readFileSync(join(root, ".github/actions/smoke-packages/action.yml"), "utf8"),
) as { inputs?: Record<string, unknown>; runs: { using: string; steps: Step[] } };
const SMOKE_ACTION = "./.github/actions/smoke-packages";
/** The composite action both Windows smoke jobs test the installer with (#120). */
const winSmokeAction = yaml.load(
  readFileSync(join(root, ".github/actions/smoke-windows/action.yml"), "utf8"),
) as { inputs?: Record<string, unknown>; runs: { using: string; steps: Step[] } };
const WIN_SMOKE_ACTION = "./.github/actions/smoke-windows";
// A GitHub expression, written without "${" so the linter does not read it as a template.
const expr = (e: string) => `$${"{{"} ${e} }}`;
/** The shared tag pruning both the draft and the package job run before computing next. */
const RELEASE_TAGS = "scripts/package/release-tags.sh";
const releaseTags = readFileSync(join(root, RELEASE_TAGS), "utf8");
const { releaseJobProblem } = versionModule as {
  releaseJobProblem: (env: Record<string, string | undefined>) => string | null;
};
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
  smokeDryRun: job("smoke-dry-run"),
  smokeWindows: job("smoke-windows"),
  smokeWindowsDryRun: job("smoke-windows-dry-run"),
};
const needs = (j: Job) => (j.needs === undefined ? [] : ([] as string[]).concat(j.needs));
const allSteps = [
  ...Object.values(release.jobs).flatMap((j) => j.steps),
  ...buildAction.runs.steps,
  ...smokeAction.runs.steps,
  ...winSmokeAction.runs.steps,
];
const runOf = (steps: Step[]) => steps.map((s) => s.run ?? "").join("\n");
const text = (s: Step) => `${s.run ?? ""}\n${JSON.stringify(s.with ?? {})}`;
/** Lines that run a gh release subcommand, anywhere in the job. */
const touchesRelease = (j: Job) =>
  j.steps.some((s) => /\bgh\s+release\b|\bgh\s+api\b/.test(s.run ?? ""));

describe("release workflow", () => {
  it("runs after CI completes on main, and by hand (the dry run); never on a push itself", () => {
    // v0.6.0 shipped from 0fcb36a while CI on that commit was red: release.yml ran on the same
    // push as ci.yml and never waited for it. Now CI finishing on main is what starts a release.
    expect(Object.keys(release.on).sort()).toEqual(["workflow_dispatch", "workflow_run"]);
    expect(release.on.workflow_run).toEqual({
      workflows: ["CI"],
      types: ["completed"],
      branches: ["main"],
    });
    // The dry run takes no inputs: nothing typed by hand can steer it.
    expect(release.on.workflow_dispatch).toBeNull();
    // workflow_run matches the workflow by its name, so a renamed CI would silently stop releases.
    expect((load("ci.yml") as unknown as { name: string }).name).toBe("CI");
  });

  it("releases only after CI succeeded for a push to main in this repo", () => {
    const words = (e: string | undefined) => (e ?? "").replace(/\s+/g, " ").trim();
    // A fork's pull request can be named main too, and its CI run also "completes" on main in
    // workflow_run's branch filter: only a push, in this repository, from main, that passed.
    expect(words(jobs.draft.if)).toBe(
      [
        "github.event_name == 'workflow_run'",
        "github.event.workflow_run.conclusion == 'success'",
        "github.event.workflow_run.event == 'push'",
        "github.event.workflow_run.head_branch == 'main'",
        "github.event.workflow_run.head_repository.full_name == github.repository",
      ].join(" && "),
    );
    // Every other release job runs only after the gated draft, so it inherits the gate.
    for (const name of ["package", "smoke", "smoke-windows", "publish", "start-mac"]) {
      expect(needs(job(name)), name).toContain("draft");
      expect(words(job(name).if), name).toBe(
        "github.event_name == 'workflow_run' && needs.draft.outputs.version != 'none'",
      );
    }
  });

  it("queues only runs that pass the gate together; every other run gets its own group", () => {
    // GitHub keeps one pending run per group and a newer one cancels it. If skipped runs (a fork
    // PR from a branch named main, a red CI run) shared the group, they could cancel a pending
    // real release. Dry runs stay one queue of their own (the event name is in the group).
    const words = (e: string | undefined) => (e ?? "").replace(/\s+/g, " ").trim();
    const gate = [
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.head_branch == 'main'",
      "github.event.workflow_run.head_repository.full_name == github.repository",
    ].join(" && ");
    const concurrency = (release as unknown as { concurrency: Record<string, unknown> })
      .concurrency;
    expect(words(String(concurrency.group))).toBe(
      `release-${expr("github.event_name")}-` +
        expr(`(github.event_name != 'workflow_run' || (${gate})) && 'gate' || github.run_id`),
    );
    expect(concurrency["cancel-in-progress"]).toBe(false);
    // The same conditions as the draft job's gate, so the two cannot drift apart.
    expect(words(jobs.draft.if)).toBe(`github.event_name == 'workflow_run' && ${gate}`);
  });

  it("builds and tags exactly the commit CI passed, not main's tip or GITHUB_SHA", () => {
    const headSha = expr("github.event.workflow_run.head_sha");
    for (const name of ["draft", "package", "smoke", "smoke-windows"]) {
      const checkouts = job(name).steps.filter((s) => s.uses?.startsWith("actions/checkout@"));
      expect(checkouts.length, name).toBe(1);
      expect(checkouts[0]?.with?.ref, name).toBe(headSha);
    }
    // GITHUB_SHA is main's tip when the event fired, which may be a newer, untested commit.
    for (const name of ["draft", "package", "smoke", "smoke-windows", "publish"]) {
      expect(runOf(job(name).steps), name).not.toContain("GITHUB_SHA");
    }
    const step = jobs.draft.steps.find((s) => s.id === "draft");
    expect(step?.env?.HEAD_SHA).toBe(headSha);
    expect(step?.run).toMatch(/gh release create "v\$VERSION" --draft --target "\$HEAD_SHA"/);
  });

  it("skips a passed commit that is no longer main's tip, before computing a version", () => {
    // The newer commit's own CI run decides; an older green run would otherwise draft from older
    // tags. Fails closed: set -e stops the job if main's tip can't be read.
    const run = runOf(jobs.draft.steps);
    // git/ref/heads/main names the branch; commits/main would also match a tag named main.
    const tip = run.indexOf('TIP="$(gh api "repos/$GH_REPO/git/ref/heads/main" --jq .object.sha)"');
    const compare = run.search(
      /if \[ "\$TIP" != "\$HEAD_SHA" \]; then[^\n]*\n[^\n]*\n\s*echo "version=none" >> "\$GITHUB_OUTPUT"\n\s*exit 0/,
    );
    const next = run.indexOf("scripts/next-version.sh");
    expect(tip).toBeGreaterThan(-1);
    expect(compare).toBeGreaterThan(tip);
    expect(next).toBeGreaterThan(compare);
  });

  it("orders the jobs draft -> package -> smoke -> publish", () => {
    expect(Object.keys(release.jobs).sort()).toEqual([
      "draft",
      "package",
      "package-dry-run",
      "publish",
      "smoke",
      "smoke-dry-run",
      "smoke-windows",
      "smoke-windows-dry-run",
      "start-mac",
    ]);
    expect(needs(jobs.draft)).toEqual([]);
    expect(needs(jobs.dryRun)).toEqual([]);
    expect(needs(jobs.package)).toEqual(["draft"]);
    expect(needs(jobs.smoke)).toEqual(expect.arrayContaining(["draft", "package"]));
    expect(needs(jobs.smokeWindows)).toEqual(expect.arrayContaining(["draft", "package"]));
    expect(needs(jobs.publish)).toEqual(
      expect.arrayContaining(["draft", "package", "smoke", "smoke-windows"]),
    );
    expect(needs(jobs.smokeDryRun)).toEqual(["package-dry-run"]);
    expect(needs(jobs.smokeWindowsDryRun)).toEqual(["package-dry-run"]);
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
    expect(run).toMatch(/gh release create "v\$VERSION" --draft --target "\$HEAD_SHA"/);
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

  it("draft and package leave out unpublished tags with the same script before computing next", () => {
    const sources = (run: string) =>
      new RegExp(
        `^\\s*\\. ${RELEASE_TAGS.replaceAll(".", "\\.")}\\n\\s*drop_unpublished_tags$`,
        "m",
      ).test(run);
    // draft: in the step that computes the version, before it does.
    const draftRun = runOf(jobs.draft.steps);
    expect(sources(draftRun)).toBe(true);
    expect(draftRun.indexOf("drop_unpublished_tags")).toBeLessThan(
      draftRun.indexOf("scripts/next-version.sh"),
    );
    // Neither job keeps its own copy of the pruning.
    for (const j of [jobs.draft, jobs.package]) expect(runOf(j.steps)).not.toContain("update-ref");
    // package: a step before the build (which computes next through version.mjs).
    const prune = jobs.package.steps.findIndex((s) => sources(s.run ?? ""));
    const build = jobs.package.steps.findIndex((s) => s.uses === BUILD_ACTION);
    expect(prune).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(prune);
    const step = jobs.package.steps[prune];
    expect(Object.keys(step?.env ?? {}).sort()).toEqual(["GH_REPO", "GH_TOKEN"]);
  });

  describe(`drop_unpublished_tags (${RELEASE_TAGS})`, () => {
    /**
     * Runs the script in a fresh scratch repo whose tags (default v0.5.0..v0.5.3) sit on one
     * commit each, with gh stubbed. `gh api` lists the releases as `--jq` would print them:
     * `states` maps a tag to "published" or "draft" (any other tag has no release). `fail`
     * makes the call fail instead, with GitHub's message: "404" for a repo gh cannot see (wrong
     * GH_REPO, or a token without access), "502" for a server error. Returns the exit status,
     * the output and the latest tag afterwards.
     */
    const prune = (
      states: Record<string, "published" | "draft">,
      { tags = ["v0.5.0", "v0.5.1", "v0.5.2", "v0.5.3"], fail = "" } = {},
    ) => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-release-tags-"));
      try {
        const env = {
          PATH: process.env.PATH,
          HOME: dir,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          RUNNER_TEMP: dir,
          GH_REPO: "owner/kinetic",
        };
        const git = (...a: string[]) => {
          const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...a], {
            cwd: dir,
            encoding: "utf8",
            env: {
              ...env,
              GIT_AUTHOR_NAME: "t",
              GIT_AUTHOR_EMAIL: "t@t",
              GIT_COMMITTER_NAME: "t",
              GIT_COMMITTER_EMAIL: "t@t",
            },
          });
          if (r.status !== 0) throw new Error(r.stderr);
          return r.stdout.trim();
        };
        git("init", "-q");
        for (const t of tags) {
          git("commit", "-q", "--allow-empty", "-m", t);
          git("tag", t);
        }
        const listing = Object.entries(states)
          .map(([tag, state]) => `${tag}\\t${state === "draft"}`)
          .join("\\n");
        const failure =
          fail === "404"
            ? 'echo "gh: Not Found (HTTP 404)" >&2; return 1'
            : fail
              ? `echo "gh: HTTP ${fail}" >&2; return 1`
              : "";
        const stub = `gh() {
  [ "$1" = api ] || { echo "unexpected gh $*" >&2; return 2; }
  ${failure}
  printf '${listing}${listing ? "\\n" : ""}'
}
`;
        const r = spawnSync(
          "bash",
          [
            "-c",
            `set -euo pipefail\n${stub}. "$1"\ndrop_unpublished_tags`,
            "bash",
            join(root, RELEASE_TAGS),
          ],
          { cwd: dir, encoding: "utf8", env },
        );
        return {
          status: r.status,
          out: r.stdout,
          err: r.stderr,
          latest: git("describe", "--tags", "--abbrev=0"),
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it("drops tags without a published release until a published one is latest", () => {
      const r = prune({ "v0.5.0": "published", "v0.5.3": "draft" });
      expect(r.status).toBe(0);
      expect(r.latest).toBe("v0.5.0");
      expect(r.out).toContain("v0.5.3 has no published release");
      expect(r.out).toContain("v0.5.2 has no published release");
      expect(r.out).toContain("v0.5.1 has no published release");
    });

    it("keeps a published latest tag", () => {
      const r = prune({ "v0.5.3": "published" });
      expect(r.status).toBe(0);
      expect(r.latest).toBe("v0.5.3");
    });

    it("stops on a gh error instead of guessing", () => {
      const r = prune({ "v0.5.3": "published" }, { fail: "502" });
      expect(r.status).not.toBe(0);
      expect(r.latest).toBe("v0.5.3");
      expect(r.err).toContain("HTTP 502");
    });

    it("stops on an HTTP 404 for the repo: that is not a missing release", () => {
      // gh release view says "release not found" for this too, which read as "no release".
      const r = prune({ "v0.5.0": "published" }, { fail: "404" });
      expect(r.status).not.toBe(0);
      expect(r.latest).toBe("v0.5.3");
      expect(r.err).toContain("HTTP 404");
      expect(r.out).not.toContain("has no published release");
    });

    it("drops up to 5 unpublished tags", () => {
      const tags = ["v0.4.0", "v0.5.0", "v0.5.1", "v0.5.2", "v0.5.3", "v0.5.4"];
      const r = prune({ "v0.4.0": "published" }, { tags });
      expect(r.status).toBe(0);
      expect(r.latest).toBe("v0.4.0");
    });

    it("fails loudly at a 6th unpublished tag instead of computing from it", () => {
      const tags = ["v0.4.0", "v0.5.0", "v0.5.1", "v0.5.2", "v0.5.3", "v0.5.4", "v0.5.5"];
      const r = prune({ "v0.4.0": "published" }, { tags });
      expect(r.status).not.toBe(0);
      expect(r.err).toMatch(/more than 5 tags.*no published release.*v0\.5\.0/);
    });
  });

  it("the package job runs where npm run package allows --release; the dry run does not", () => {
    // What GitHub sets for a job of this workflow, from its triggers and the jobs' conditions.
    // A workflow_run run sees main as its ref (GitHub runs it from the default branch).
    const branches = (release.on.workflow_run as { branches: string[] }).branches;
    expect(branches).toEqual(["main"]);
    expect(jobs.package.if).toContain("github.event_name == 'workflow_run'");
    const envFor = (event: string) => ({
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: event,
      GITHUB_REF: `refs/heads/${branches[0]}`,
      GITHUB_WORKFLOW_REF: "owner/kinetic/.github/workflows/release.yml@refs/heads/main",
    });
    expect(releaseJobProblem(envFor("workflow_run"))).toBeNull();
    expect(releaseJobProblem(envFor("workflow_dispatch"))).toMatch(/GITHUB_EVENT_NAME/);
    // A push no longer releases: only CI finishing does.
    expect(releaseJobProblem(envFor("push"))).toMatch(/GITHUB_EVENT_NAME/);
  });

  it("on a manual run only the dry run builds, with read-only access", () => {
    for (const name of ["draft", "package", "smoke", "smoke-windows", "publish"]) {
      expect(job(name).if ?? "", name).toContain("github.event_name == 'workflow_run'");
      expect(job(name).if ?? "", name).not.toContain("workflow_dispatch");
    }
    expect(jobs.dryRun.if).toBe("github.event_name == 'workflow_dispatch'");
    expect(jobs.dryRun.permissions).toEqual({ contents: "read" });
    expect(touchesRelease(jobs.dryRun)).toBe(false);
    for (const s of jobs.dryRun.steps) expect(Object.keys(s.env ?? {})).not.toContain("GH_TOKEN");
    // The dry run smoke-tests what it built, read-only too, so a broken package fails before a
    // release does (v0.6.0's export crash on 24.04 was first seen by the release itself).
    for (const j of [jobs.smokeDryRun, jobs.smokeWindowsDryRun]) {
      expect(j.if).toBe("github.event_name == 'workflow_dispatch'");
      expect(j.permissions).toEqual({ contents: "read" });
      expect(touchesRelease(j)).toBe(false);
      for (const s of j.steps) expect(Object.keys(s.env ?? {})).not.toContain("GH_TOKEN");
    }
    const artifact = jobs.dryRun.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(artifact?.with?.["if-no-files-found"]).toBe("error");
    expect(Number(artifact?.with?.["retention-days"])).toBeLessThanOrEqual(3);
    expect(String(artifact?.with?.path)).toContain("latest*.yml");
    // The dry run builds exactly what a release builds.
    expect(jobs.dryRun.steps.some((s) => s.uses === BUILD_ACTION)).toBe(true);
    expect(jobs.package.steps.some((s) => s.uses === BUILD_ACTION)).toBe(true);
  });

  it("only the package job builds a release; the dry run is a build numbered by the run", () => {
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
    for (const j of [jobs.smoke, jobs.smokeDryRun]) {
      expect(j.strategy?.matrix?.os).toEqual(["ubuntu-22.04", "ubuntu-24.04"]);
      const uses = j.steps.find((s) => s.uses === SMOKE_ACTION);
      expect(uses?.with?.os).toBe(expr("matrix.os"));
      expect(uses?.with?.dir).toBe(`${expr("runner.temp")}/pkg`);
    }
    expect(smokeAction.runs.using).toBe("composite");
    for (const s of [...jobs.smoke.steps, ...jobs.smokeDryRun.steps, ...smokeAction.runs.steps]) {
      expect(text(s)).not.toContain("apparmor_restrict_unprivileged_userns");
    }
    expect(runOf(smokeAction.runs.steps)).toContain("scripts/package/smoke.sh");
  });

  it("smokes the artifact the dry run uploaded", () => {
    const up = jobs.dryRun.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    for (const j of [jobs.smokeDryRun, jobs.smokeWindowsDryRun]) {
      const down = j.steps.find((s) => s.uses?.startsWith("actions/download-artifact@"));
      expect(down?.with?.name).toBe(up?.with?.name);
      expect(down?.with?.path).toBe(`${expr("runner.temp")}/pkg`);
    }
  });

  it("smoke-tests the Windows installer on Windows: installed, started, Settings' window (#120)", () => {
    for (const j of [jobs.smokeWindows, jobs.smokeWindowsDryRun]) {
      expect(j["runs-on"]).toBe("windows-latest");
      const uses = j.steps.find((s) => s.uses === WIN_SMOKE_ACTION);
      expect(uses?.with?.dir).toBe(`${expr("runner.temp")}/pkg`);
    }
    // the release's job takes the installer from the draft, as the Linux smoke job does
    const download = runOf(jobs.smokeWindows.steps);
    expect(download).toContain("gh release download");
    expect(download).toContain('--pattern "Kinetic-$VERSION-windows-x64-setup.exe"');
    expect(winSmokeAction.runs.using).toBe("composite");
    const run = runOf(winSmokeAction.runs.steps);
    expect(run).toContain("scripts/package/smoke-windows.ps1");
    const ps1 = readFileSync(join(root, "scripts/package/smoke-windows.ps1"), "utf8");
    // what it requires of the app's smoke line, as smoke.sh does on Linux
    expect(ps1).toContain("KINETIC_SMOKE");
    expect(ps1).toContain("settingsWindow");
    expect(ps1).toContain("/S");
    // the MCP server, as installed and from a folder with a difficult name; a failure ends the script
    expect(ps1).toContain("foreach ($program in @($exe, (Join-Path $odd 'Kinetic.exe')))");
    expect(ps1).toMatch(/smoke-mcp\.mjs[^\n]*\r?\n\s*if \(\$LASTEXITCODE -ne 0\) \{ Fail /);
    // the launch's handle is taken at once, so its exit code is still there after WaitForExit
    // (review-t7 I1 point 4): .NET reads it through the handle the process object holds
    expect(ps1).toMatch(/\$p = Start-Process [^\n]*-PassThru\r?\n\$null = \$p\.Handle[^\n]*\r?\n/);
  });

  it("builds on Ubuntu 24.04 with wine, verifies, then uploads", () => {
    expect(jobs.package["runs-on"]).toBe("ubuntu-24.04");
    expect(jobs.dryRun["runs-on"]).toBe("ubuntu-24.04");
    expect(buildAction.runs.using).toBe("composite");
    const run = runOf(buildAction.runs.steps);
    const order = [
      "wine",
      "npm ci",
      "npm run package",
      "scripts/package/verify.mjs",
      "scripts/package/aac-source.mjs make apps/desktop/release/source",
    ];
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
    // the sound encoder's source, which publishing requires
    expect(upload).toContain(
      '"apps/desktop/release/source/Kinetic-$VERSION-aac-encoder-source.tar.gz"',
    );
    expect(upload).not.toMatch(/\[ -f /);
  });

  it("expects the sandbox on everywhere except the AppImage on 24.04", () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-smoke-action-"));
    // as bash spells it ($DIR/...), also on Windows, where join() would use backslashes
    const appImage = `${dir}/Kinetic-1.2.3-linux-x64.AppImage`;
    writeFileSync(appImage, "");
    const launches = (os: string) => {
      const out: string[] = [];
      const steps = smokeAction.runs.steps.filter((s) =>
        s.run?.includes("scripts/package/smoke.sh"),
      );
      for (const s of steps) {
        const stub = 'smoke() { printf "%s|%s\\n" "$SMOKE_SANDBOX_HINT" "$*"; }\n';
        const script = stub + (s.run ?? "").replaceAll("bash scripts/package/smoke.sh", "smoke");
        const r = spawnSync("bash", ["-c", script], {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            MATRIX_OS: os,
            DIR: dir,
            SMOKE_SANDBOX_HINT: "",
          },
        });
        expect(r.status, r.stderr).toBe(0);
        out.push(...r.stdout.trim().split("\n"));
      }
      return out;
    };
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
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps the default success gate: no always(), failure() or cancelled()", () => {
    for (const [name, j] of Object.entries(release.jobs)) {
      expect(j.if ?? "", name).not.toMatch(/always\(\)|failure\(\)|cancelled\(\)/);
    }
  });

  it("measures the build and each download before running it, even in dry runs", () => {
    for (const [build, linux, windows] of [
      [jobs.package, jobs.smoke, jobs.smokeWindows],
      [jobs.dryRun, jobs.smokeDryRun, jobs.smokeWindowsDryRun],
    ] as const) {
      const dry = build === jobs.dryRun;
      const source = dry ? "package-dry-run" : "package";
      const commit = expr(dry ? "github.sha" : "github.event.workflow_run.head_sha");
      const steps = build.steps;
      const observed = steps.findIndex((s) => s.id === "measured");
      expect(observed).toBeGreaterThan(steps.findIndex((s) => s.uses === BUILD_ACTION));
      expect(steps[observed]?.run).toContain("observe primary apps/desktop/release/out");
      expect(steps[observed]?.env?.COMMIT).toBe(commit);
      expect(build.outputs?.primary).toBe(expr("steps.measured.outputs.primary"));
      for (const job of [linux, windows]) {
        const at = job.steps.findIndex((s) => s.run?.includes("release-evidence.mjs observe"));
        const measure = job.steps[at];
        const action = job === linux ? SMOKE_ACTION : WIN_SMOKE_ACTION;
        expect(at).toBeGreaterThan(
          job.steps.findIndex((s) => /download/.test(s.uses ?? s.run ?? "")),
        );
        expect(at).toBeLessThan(job.steps.findIndex((s) => s.uses === action));
        expect(measure?.env?.COMMIT).toBe(commit);
        expect(measure?.env?.BUILD).toBe(expr(["needs", source, "outputs.primary"].join(".")));
        expect(measure?.run).toContain('"$RUNNER_TEMP/pkg"');
        if (!dry) {
          expect(measure?.id).toBe("measured");
          expect(measure?.env?.TAG).toBe(`v${expr("needs.draft.outputs.version")}`);
          if (job === linux) expect(measure?.env?.OS).toBe(expr("matrix.os"));
        }
      }
    }
    expect(jobs.smoke.outputs).toEqual({
      ubuntu2204: expr("steps.measured.outputs.ubuntu2204"),
      ubuntu2404: expr("steps.measured.outputs.ubuntu2404"),
    });
    expect(jobs.smokeWindows.outputs?.windows).toBe(expr("steps.measured.outputs.windows"));
  });

  it("attests only matching evidence and publishes the same draft by ID", () => {
    expect(jobs.draft.outputs?.release).toBe(expr("steps.draft.outputs.release"));
    const steps = jobs.publish.steps;
    expect(steps.find((s) => s.uses?.startsWith("actions/checkout@"))?.with?.ref).toBe(
      expr("github.event.workflow_run.head_sha"),
    );
    const prepare = steps.findIndex((s) => s.run?.includes("release-evidence.mjs prepare primary"));
    const attest = steps.findIndex((s) => s.uses?.startsWith("actions/attest@"));
    const finish = steps.findIndex((s) => s.run?.includes("release-evidence.mjs finish primary"));
    const publish = steps.findIndex((s) =>
      s.run?.includes('gh api --method PATCH "repos/$GH_REPO/releases/$RELEASE_ID"'),
    );
    expect(prepare).toBeGreaterThan(-1);
    expect(attest).toBeGreaterThan(prepare);
    expect(finish).toBeGreaterThan(attest);
    expect(publish).toBeGreaterThan(finish);
    expect(steps[publish]?.run).toContain("-F draft=false -f make_latest=true");
    expect(jobs.publish.env).toMatchObject({
      TAG: `v${expr("needs.draft.outputs.version")}`,
      COMMIT: expr("github.event.workflow_run.head_sha"),
      RELEASE_ID: expr("needs.draft.outputs.release"),
      BUILD: expr("needs.package.outputs.primary"),
      UBUNTU2204: expr("needs.smoke.outputs.ubuntu2204"),
      UBUNTU2404: expr("needs.smoke.outputs.ubuntu2404"),
      WINDOWS: expr("needs.smoke-windows.outputs.windows"),
    });
    expect(steps[attest]?.with).toEqual({
      "subject-path": expr("steps.prepared.outputs.manifest"),
      "create-storage-record": false,
    });
    expect(steps[finish]?.env?.BUNDLE).toBe(expr("steps.attest.outputs.bundle-path"));
    for (const step of [steps[prepare], steps[attest], steps[finish], steps[publish]]) {
      expect(step?.if).toBeUndefined();
      expect(step?.["continue-on-error"]).toBeUndefined();
    }
    expect(allSteps.filter((s) => s.uses?.startsWith("actions/attest@"))).toEqual([steps[attest]]);
  });

  it("gives write access only to jobs that touch releases", () => {
    expect(release.permissions).toEqual({});
    for (const [name, j] of Object.entries(release.jobs)) {
      const write = Object.entries(j.permissions ?? {}).filter(([, v]) => v === "write");
      if (name === "publish") {
        expect(j.permissions).toEqual({
          contents: "write",
          "id-token": "write",
          attestations: "write",
        });
        continue;
      }
      // start-mac writes to no release: it only starts release-mac.yml (release-mac.test.ts).
      const scopeOf = name === "start-mac" ? "actions" : "contents";
      for (const [scope] of write) expect(scope, name).toBe(scopeOf);
      if (write.length > 0 && name !== "start-mac") expect(touchesRelease(j), name).toBe(true);
    }
  });

  it("gives contents: write to every job that sources release-tags.sh", () => {
    // release_state lists the releases, and only a token with push access sees drafts: with a
    // read-only token a draft would read "missing", and a second draft with that tag would follow.
    const sourcesTags = (steps: Step[]) => steps.some((s) => (s.run ?? "").includes(RELEASE_TAGS));
    const sourcing: string[] = [];
    for (const file of readdirSync(join(root, ".github/workflows"))) {
      if (!/\.ya?ml$/.test(file)) continue;
      const wf = load(file);
      for (const [name, j] of Object.entries(wf.jobs)) {
        const viaAction = j.steps.some(
          (s) => s.uses === BUILD_ACTION && sourcesTags(buildAction.runs.steps),
        );
        if (!sourcesTags(j.steps) && !viaAction) continue;
        sourcing.push(`${file}:${name}`);
        expect((j.permissions ?? wf.permissions)?.contents, `${file}:${name}`).toBe("write");
      }
    }
    // The draft and package jobs source it; an empty list would make this test pass on nothing.
    expect(sourcing).toEqual(expect.arrayContaining(["release.yml:draft", "release.yml:package"]));
  });

  it("lets set -e see every failing command substitution", () => {
    // `[ "$(cmd)" = x ]`, `local v="$(cmd)"` or `echo "$(cmd)"` ignore cmd's exit status. Assign
    // first (`v="$(cmd)"`), or test it in an `if v="$(cmd)"; then`.
    const scripts = [
      ...allSteps
        .filter((s) => s.run)
        .map((s) => ({ name: s.name ?? s.run ?? "", run: s.run ?? "" })),
      { name: "smoke.sh", run: readFileSync(join(root, "scripts/package/smoke.sh"), "utf8") },
      { name: RELEASE_TAGS, run: releaseTags },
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
    // ci.yml only uploads; a download must match the upload's major (one artifact format).
    const upload = majors.get("actions/upload-artifact") ?? "";
    majors.set("actions/download-artifact", upload.replace("upload-artifact", "download-artifact"));
    // the jobs that sign pin commits instead (below)
    const signing = signingJobs(release).flatMap((j) => j.steps);
    const others = allSteps.filter((s) => !signing.includes(s));
    for (const s of others.filter((s) => s.uses && !s.uses.startsWith("./"))) {
      const name = s.uses?.split("@")[0] ?? "";
      expect(majors.get(name), s.uses).toBe(s.uses);
    }
  });
});

describe("the jobs that can sign a release", () => {
  it.each(["release.yml", "release-mac.yml"])("%s pins their actions to commits", (name) => {
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    const text = readFileSync(join(root, ".github/workflows", name), "utf8");
    const used = signingJobs(load(name)).flatMap((j) => j.steps.flatMap((s) => s.uses ?? []));
    expect(used).not.toEqual([]);
    for (const uses of used) {
      expect(uses).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40}$/);
      // the version in the comment is what Dependabot and a reader go by
      const major = text.split(`${uses} # v`)[1]?.match(/^(\d+)\.\d+\.\d+\n/)?.[1];
      expect(major, uses).toBeDefined();
      if (uses.startsWith("actions/checkout@")) expect(ci).toContain(`actions/checkout@v${major}`);
      if (uses.startsWith("actions/download-artifact@"))
        expect(ci).toContain(`actions/upload-artifact@v${major}`);
    }
  });
});

describe("PR workflows never package", () => {
  it("ci.yml keeps its triggers", () => {
    expect(load("ci.yml").on).toEqual({ push: { branches: ["main"] }, pull_request: null });
  });

  it("ci.yml cancels a PR's older run; every run on main has a group of its own", () => {
    const { concurrency } = load("ci.yml") as unknown as { concurrency: unknown };
    expect(concurrency).toEqual({
      group: `ci-${expr("github.event_name == 'pull_request' && github.ref || github.run_id")}`,
      "cancel-in-progress": expr("github.event_name == 'pull_request'"),
    });
  });

  it("ci.yml runs the integration tests through the script's xvfb mode (one Xvfb setup)", () => {
    const job = load("ci.yml").jobs.integration;
    expect(job).toBeDefined();
    const runs = (job?.steps ?? []).map((s) => s.run ?? "");
    // its own xvfb-run line would bypass XVFB_SERVER_ARGS (-noreset) in test-integration.mjs
    for (const r of runs) expect(r).not.toContain("xvfb-run");
    const step = job?.steps.find((s) => s.run?.includes("npm run test:integration"));
    expect(step?.env?.KINETIC_VDISPLAY).toBe("xvfb");
  });

  it("release-preview.yml keeps its triggers", () => {
    expect(load("release-preview.yml").on).toEqual({ pull_request: { branches: ["main"] } });
  });

  it("release-preview.yml says when agent tools weren't measured since they changed", () => {
    const runs = Object.values(load("release-preview.yml").jobs).flatMap((j) => j.steps);
    const step = runs.find((s) => s.run?.includes("Merging this releases"));
    expect(step?.run).toContain("tsx evals/mcp/baseline.ts");
  });

  it("neither runs npm run package", () => {
    for (const name of ["ci.yml", "release-preview.yml"]) {
      const steps = Object.values(load(name).jobs).flatMap((j) => j.steps);
      for (const s of steps) expect(s.run ?? "").not.toContain("npm run package");
    }
  });
});
