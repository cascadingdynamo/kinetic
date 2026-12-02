// The release workflow's shape: draft -> package -> smoke -> publish, never a hand-made tag, and
// PR CI never packages (the owner's Actions minutes). Parses the YAML; it cannot run the jobs.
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
};
const needs = (j: Job) => (j.needs === undefined ? [] : ([] as string[]).concat(j.needs));
const allSteps = Object.values(release.jobs).flatMap((j) => j.steps);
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
    expect(Object.keys(release.jobs).sort()).toEqual(["draft", "package", "publish", "smoke"]);
    expect(needs(jobs.draft)).toEqual([]);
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

  it("on a manual run only builds: draft, smoke and publish are skipped", () => {
    for (const name of ["draft", "smoke", "publish"]) {
      expect(job(name).if ?? "").toContain("github.event_name == 'push'");
    }
    expect(jobs.package.if ?? "").toContain("github.event_name == 'workflow_dispatch'");
    // The package job's release upload is push-only; the dry run keeps the files as an artifact.
    for (const s of jobs.package.steps.filter((s) => /\bgh\s+release\b/.test(s.run ?? ""))) {
      expect(s.if ?? "").toContain("github.event_name == 'push'");
    }
    const artifact = jobs.package.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(artifact?.if ?? "").toContain("github.event_name == 'workflow_dispatch'");
    expect(Number(artifact?.with?.["retention-days"])).toBeLessThanOrEqual(3);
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
    const run = jobs.package.steps.map((s) => s.run ?? "").join("\n");
    const order = ["wine", "npm run package", "scripts/package/verify.mjs", "gh release upload"];
    const at = order.map((w) => run.indexOf(w));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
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
    for (const s of allSteps.filter((s) => s.uses)) {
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
