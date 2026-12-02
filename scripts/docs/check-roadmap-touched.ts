import { arg, git, isMain } from "./lib.ts";

export const ROADMAP = "ROADMAP.md";
/**
 * GitHub's closing keywords before an issue: `#12`, `owner/repo#12` or an issue URL, with an
 * optional colon (`Closes:#12`). "Part of #N" does not count.
 */
const CLOSES =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*(?:(?:[\w.-]+\/[\w.-]+)?#\d+|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/i;
const TRAILER = /^Roadmap: unaffected[ \t]*[—–-][ \t]*(\S.*)$/m;
const PLAN_DIRS = /^docs\/(?:superpowers\/plans|archive)\//;

export type Result = { ok: boolean; reasons: string[]; failures: string[] };

/**
 * On a PR, work that closes an issue, or adds or moves a plan, must update ROADMAP.md in the
 * same PR, or carry a commit trailer `Roadmap: unaffected — <reason>`.
 */
export function checkRoadmapTouched(opts: { root: string; base: string; prBody?: string }): Result {
  const { root, base, prBody = "" } = opts;
  const messages = git(root, "log", "--format=%B%x00", `${base}..HEAD`).split("\0");
  const statuses = git(root, "diff", "--name-status", "-M", `${base}...HEAD`)
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"));

  const reasons: string[] = [];
  const closer = [prBody, ...messages].map((m) => CLOSES.exec(m)?.[0]).find(Boolean);
  if (closer) reasons.push(`it closes an issue ("${closer}")`);
  for (const [status = "", ...paths] of statuses) {
    if (!/^[ACR]/.test(status)) continue;
    if (paths.some((p) => PLAN_DIRS.test(p))) {
      reasons.push(`it adds or moves ${paths.join(" → ")}`);
      break;
    }
  }
  if (reasons.length === 0) return { ok: true, reasons, failures: [] };

  const touched = statuses.some((parts) => parts.slice(1).includes(ROADMAP));
  const unaffected = messages.some((m) => TRAILER.test(m));
  if (touched || unaffected) return { ok: true, reasons, failures: [] };
  return {
    ok: false,
    reasons,
    failures: [
      `${ROADMAP} did not change, but this PR finishes or plans work: ${reasons.join("; ")}.\n` +
        `  Update ${ROADMAP}, or add a commit trailer: \`Roadmap: unaffected — <reason>\` (the reason is required).`,
    ],
  };
}

if (isMain(import.meta.url)) {
  const base = arg("--base");
  if (!base) {
    console.error("usage: check-roadmap-touched.ts --base <ref> (PR body in the PR_BODY variable)");
    process.exit(2);
  }
  const r = checkRoadmapTouched({ root: process.cwd(), base, prBody: process.env.PR_BODY ?? "" });
  for (const f of r.failures) console.error(f);
  if (!r.ok) process.exit(1);
  console.log(
    r.reasons.length === 0
      ? "roadmap: nothing in this PR closes an issue or adds a plan"
      : "roadmap: ROADMAP.md changed, or a Roadmap: unaffected trailer gives the reason",
  );
}
