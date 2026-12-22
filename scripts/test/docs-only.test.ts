// Which PRs skip the Linux app tests (scripts/docs-only.mjs), and that ci.yml uses the answer
// safely: every required check still reports, and main always runs everything.
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commit, isolatedGitEnv, sh, tempRepo } from "../docs/test/helpers.js";
// @ts-expect-error plain .mjs script
import * as script from "../docs-only.mjs";

const root = join(import.meta.dirname, "../..");
const judge = (raw: string): boolean => script.judge(raw).docsOnly;
/** One record of git diff-tree --raw -z. */
const change = (status: string, paths: string[], modes = "100644 100644") =>
  [`:${modes} aaaa bbbb ${status}`, ...paths, ""].join("\0");

describe("judge", () => {
  it("accepts documentation, odd names included", () => {
    for (const path of [
      "README.md",
      "ROADMAP.md",
      "docs/doc-map.json",
      "docs/guide/a b.md",
      'docs/it\'s "quoted".md',
      "docs/two\nlines.md",
      "docs/überblick/日本.png",
      "docs/brand/mark.svg",
    ]) {
      expect(judge(change("M", [path])), path).toBe(true);
    }
    expect(judge(change("D", ["docs/old.md"], "100644 000000"))).toBe(true);
    expect(judge(change("R090", ["docs/a.md", "docs/b.md"]))).toBe(true);
  });

  it("refuses every other path", () => {
    for (const path of [
      "docs-extra/a.md",
      "apps/x/docs/a.md",
      "apps/README.md",
      "README.md.ts",
      "README.md\n",
      "CLAUDE.md",
      "docs",
      "docs/tool.mjs",
      "docs/generated/cli.md",
      "scripts/docs-only.mjs",
      ".github/workflows/ci.yml",
      "x\ndocs/a.md",
    ]) {
      expect(judge(change("M", [path])), path).toBe(false);
      expect(judge(change("M", ["docs/a.md"]) + change("M", [path])), path).toBe(false);
      expect(judge(change("R100", [path, "docs/a.md"])), path).toBe(false);
      expect(judge(change("R100", ["docs/a.md", path])), path).toBe(false);
      expect(judge(change("C100", [path, "docs/a.md"])), path).toBe(false);
    }
  });

  it("refuses symlinks, submodules, mode changes and unknown statuses", () => {
    for (const modes of ["000000 120000", "000000 160000", "100644 100755", "100755 100755"]) {
      expect(judge(change("M", ["docs/a.md"], modes)), modes).toBe(false);
    }
    for (const status of ["T", "U", "X"]) expect(judge(change(status, ["docs/a.md"]))).toBe(false);
  });

  it("refuses an empty, cut or unreadable list", () => {
    const whole = change("M", ["docs/a.md"]);
    for (const raw of ["", "\0", "docs/a.md\n", whole.slice(0, -1), `${whole.split("\0")[0]}\0`]) {
      expect(judge(raw), JSON.stringify(raw)).toBe(false);
    }
    expect(judge(change("R100", ["docs/a.md"]))).toBe(false);
  });
});

/** A PR of these steps, merged into a main that has moved on meanwhile, as GitHub merges it. */
function mergedPr(...steps: ((dir: string) => void)[]): string {
  const code = "export const one = 1;\nexport const two = 2;\nexport const three = 3;\n";
  const dir = tempRepo({ "docs/a.md": "a\n", "src/a.ts": code }, true);
  sh(dir, "switch", "-q", "-c", "pr");
  for (const step of steps) {
    step(dir);
    commit(dir, {}, "docs: step");
  }
  sh(dir, "switch", "-q", "main");
  commit(dir, { "src/moved.ts": "main moved\n" }, "feat: other");
  const user = ["-c", "user.email=t@example.invalid", "-c", "user.name=t"];
  sh(
    dir,
    ...user,
    "-c",
    "commit.gpgsign=false",
    "-c",
    "merge.directoryRenames=false",
    "merge",
    "-q",
    "--no-ff",
    "-m",
    "merge",
    "pr",
  );
  return dir;
}
const put = (path: string, text: string) => (dir: string) => writeFileSync(join(dir, path), text);

describe("a PR's merge commit", () => {
  const verdict = (dir: string, head?: string): boolean =>
    script.judgeMerge("HEAD", { cwd: dir, head }).docsOnly;

  it("is judged against the branch as it is now, over the whole PR", () => {
    const docs = mergedPr(put("docs/ü b.md", "new\n"), (dir) => rmSync(join(dir, "docs/a.md")));
    expect(verdict(docs)).toBe(true);
    expect(verdict(docs, sh(docs, "rev-parse", "HEAD^2").trim())).toBe(true);
    // the last push holds only docs, an earlier one code
    expect(verdict(mergedPr(put("src/a.ts", "x\n"), put("docs/a.md", "b\n")))).toBe(false);
  });

  it("needs the full suite when code is moved or copied into docs", () => {
    const moved = mergedPr((dir) => renameSync(join(dir, "src/a.ts"), join(dir, "docs/code.md")));
    expect(verdict(moved)).toBe(false);
    const copied = mergedPr((dir) =>
      writeFileSync(join(dir, "docs/code.md"), readFileSync(join(dir, "src/a.ts"))),
    );
    expect(verdict(copied)).toBe(false);
  });

  it("needs the full suite when it isn't this PR's merge", () => {
    const dir = mergedPr(put("docs/a.md", "b\n"));
    expect(verdict(dir, "0".repeat(40))).toBe(false);
    expect(verdict(dir, "")).toBe(false);
    sh(dir, "switch", "-q", "pr");
    expect(verdict(dir)).toBe(false);
  });

  it("writes the answer for the workflow, and none when it fails", () => {
    const dir = mergedPr(put("docs/a.md", "b\n"));
    const run = (name: string, at: string) => {
      const out = join(dir, name);
      writeFileSync(out, "");
      const env = { ...isolatedGitEnv(dir), GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: `${out}.md` };
      const args = [join(root, "scripts/docs-only.mjs"), at];
      const { status, stdout } = spawnSync(process.execPath, args, {
        cwd: dir,
        env,
        encoding: "utf8",
      });
      return { status, stdout, output: readFileSync(out, "utf8") };
    };
    const ok = run("ok", "HEAD");
    expect(ok).toMatchObject({ status: 0, output: "docs_only=true\n" });
    expect(ok.stdout).toContain("the app tests did NOT run");
    expect(readFileSync(join(dir, "ok.md"), "utf8")).toBe(ok.stdout);
    expect(run("full", "HEAD^1")).toMatchObject({ status: 0, output: "docs_only=false\n" });
    const crash = run("crash", "no-such-commit");
    expect(crash.status).not.toBe(0);
    expect(crash.output).toBe("");
  });
});

describe("ci.yml", () => {
  interface Step {
    id?: string;
    if?: string;
    name?: string;
    run?: string;
    uses?: string;
    with?: Record<string, unknown>;
    env?: Record<string, string>;
    "continue-on-error"?: boolean;
  }
  interface Job {
    name?: string;
    if?: string;
    needs?: unknown;
    strategy?: unknown;
    "continue-on-error"?: unknown;
    steps: Step[];
  }
  const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };
  const { on, jobs } = yaml.load(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")) as {
    on: unknown;
    jobs: Record<string, Job>;
  };
  const check = jobs.check as Job;
  const integration = jobs.integration as Job;
  const at = integration.steps.findIndex((s) => s.id === "scope");
  const scope = integration.steps[at] as Step;

  it("starts for every PR and every push to main: a path filter would leave checks unreported", () => {
    expect(on).toEqual({ push: { branches: ["main"] }, pull_request: null });
  });

  it("keeps the required check names", () => {
    expect(Object.keys(jobs)).toEqual(["check", "integration"]);
    expect(check.name).toBeUndefined();
    expect(integration.name).toBe(
      "integration$" +
        "{{ matrix.slow_io && format(' (slow disk {0})', matrix.shard) || matrix.editing && ' (editing, Ubuntu 22.04)' || '' }}",
    );
    const shard = (n: string) => ({ slow_io: "400", shard: n });
    expect(integration.strategy).toEqual({
      "fail-fast": false,
      matrix: {
        include: [
          { slow_io: "", shard: "", timeout: 45 },
          ...["1", "2", "3", "4", "5", "6"].map(shard),
          { editing: true, os: "ubuntu-22.04" },
        ],
      },
    });
  });

  it("skips no job as a whole: GitHub counts a skipped required check as passed", () => {
    for (const job of [check, integration]) {
      expect(job.if).toBeUndefined();
      expect(job.needs).toBeUndefined();
      // it would report a failed job as passed
      expect(job["continue-on-error"]).toBeUndefined();
    }
  });

  it("leaves the check job out of it", () => {
    expect(JSON.stringify(check)).not.toMatch(/scope|docs.only/);
  });

  it("asks only for a PR into main, never for main itself, and survives a crash", () => {
    expect(scope.if).toBe("github.event_name == 'pull_request' && github.base_ref == 'main'");
    expect(scope.run).toBe("node scripts/docs-only.mjs");
    expect(scope.env?.PR_HEAD).toContain("github.event.pull_request.head.sha");
    expect(scope["continue-on-error"]).toBe(true);
    // the merge commit and both its parents
    const checkout = integration.steps.find((s) => s.uses?.startsWith("actions/checkout"));
    expect(checkout?.with?.["fetch-depth"]).toBe(2);
    expect(checkout?.with?.ref).toBeUndefined();
  });

  it("runs every later step unless the answer is a clear yes", () => {
    const full = "steps.scope.outputs.docs_only != 'true'";
    const and = (first: string) => `$${"{{"} ${first} && ${full} }}`;
    expect(integration.steps.slice(at + 1).map((s) => [s.name ?? s.run ?? s.uses, s.if])).toEqual([
      ["actions/setup-node@v7", full],
      ["Install a virtual display and Electron's system libraries", full],
      ["Allow Electron's sandbox", and("!matrix.editing")],
      ["npm ci", full],
      ["Integration tests", full],
      ["Check the job's time against the job timeout", and("!matrix.editing && !cancelled()")],
      ["actions/upload-artifact@v7", and("matrix.shard && !cancelled()")],
      ["actions/upload-artifact@v7", and("!matrix.editing && !cancelled()")],
    ]);
    expect(integration.steps.slice(0, at).map((s) => s.uses ?? s.name)).toEqual([
      "Note the start time",
      expect.stringMatching(/^actions\/checkout@/),
    ]);
  });
});
