// Whether a pull request changes only documentation, so CI can leave out the Linux app tests
// (.github/workflows/ci.yml, #547). Says yes only when every changed file is on the list below;
// everything else, a failure of this script included, means the full suite.
//
//   node scripts/docs-only.mjs [merge commit]
//
// It reads the merge commit GitHub makes for the PR (what the jobs test): its first parent is the
// branch the PR merges into, so the comparison is the whole PR, whatever the last push held and
// however far that branch has moved.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isMain } from "./is-main.mjs";

// Only what no app test, build step or package reads. Generated docs are left out: they change
// with the code they describe.
const DOCS =
  /^(README\.md|ROADMAP\.md|docs\/doc-map\.json|docs\/(?!generated\/).+\.(md|png|svg))$/s;

/** Judges the output of git diff-tree --raw -z: { docsOnly, why }. */
export function judge(raw) {
  const full = (why) => ({ docsOnly: false, why });
  const parts = raw.split("\0");
  if (parts.pop() !== "" || parts.length === 0) return full("the list of changes is empty or cut");
  let count = 0;
  while (parts.length > 0) {
    // Ordinary files only: not a symlink, a submodule, an executable or a change of mode.
    const change = /^:(?:000000|100644) (?:000000|100644) \S+ \S+ (?:[AMD]|([RC])\d+)$/.exec(
      parts.shift(),
    );
    // A rename or copy names two files, and both must be documentation.
    const paths = parts.splice(0, change?.[1] ? 2 : 1);
    if (!change) return full(`not a plain change of a file: ${JSON.stringify(paths[0])}`);
    if (paths.length < (change[1] ? 2 : 1)) return full("the list of changes is cut");
    const other = paths.find((p) => !DOCS.test(p));
    if (other !== undefined) return full(`not documentation: ${JSON.stringify(other)}`);
    count += 1;
  }
  return { docsOnly: true, why: `documentation files changed: ${count}` };
}

/** Judges a PR's merge commit. "head", when given, must be the PR's newest commit. */
export function judgeMerge(commit, { cwd, head } = {}) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const parents = git("rev-list", "--parents", "-n", "1", commit).trim().split(" ").slice(1);
  if (parents.length !== 2 || (head !== undefined && parents[1] !== head)) {
    return { docsOnly: false, why: "not the merge commit of this pull request" };
  }
  const flags = ["-r", "-z", "--raw", "-C", "--find-copies-harder", "-l0"];
  return judge(git("diff-tree", ...flags, "--ignore-submodules=none", parents[0], commit));
}

if (isMain(import.meta.url)) {
  const { PR_HEAD, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const { docsOnly, why } = judgeMerge(process.argv[2] ?? "HEAD", { head: PR_HEAD });
  const line = docsOnly
    ? `Docs-only change (${why}): the app tests did NOT run in this job.`
    : `Full suite: ${why}.`;
  console.log(line);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${line}\n`);
  // Last, so a failure before this line leaves the output unset: the full suite.
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `docs_only=${docsOnly}\n`);
}
