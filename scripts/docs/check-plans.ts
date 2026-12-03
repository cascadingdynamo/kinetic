/**
 * Every task of a plan dated after 2026-12-02 states its risk tier, decided when the task is
 * written: a line `**Risk:** High|Medium|Low. <reason>` between its `### Task` heading and the
 * next heading. Review depth follows the tier (CLAUDE.md, Plans). Older plans predate the rule.
 * Runs as part of `npm run docs:check`.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Finding, formatFinding, isMain, readText } from "./lib.ts";

const PLANS = "docs/superpowers/plans";
/** Plans dated after this day must have a tier on every task. */
export const RULE_SINCE = "2026-12-02";
const DATED = /^(\d{4}-\d{2}-\d{2})-.*\.md$/;
const TASK = /^### (Task [^:]+)/;
const HEADING = /^#{1,3} /;
const RISK = /^\*\*Risk:\*\*\s*(\S+?)[.:,;]?(?:\s+(.*))?$/;
const TIERS = ["High", "Medium", "Low"];

export function checkPlans(root: string): Finding[] {
  const dir = join(root, PLANS);
  if (!existsSync(dir)) return [];
  const found: Finding[] = [];
  for (const name of readdirSync(dir).sort()) {
    const date = DATED.exec(name)?.[1];
    if (!date || date <= RULE_SINCE) continue;
    const file = `${PLANS}/${name}`;
    const lines = readText(root, file).split("\n");
    lines.forEach((line, i) => {
      const task = TASK.exec(line)?.[1];
      if (!task) return;
      let risk: RegExpExecArray | null = null;
      for (const next of lines.slice(i + 1)) {
        if (HEADING.test(next)) break;
        risk = RISK.exec(next.trim());
        if (risk) break;
      }
      const at = { file, line: i + 1 };
      if (!risk) {
        found.push({
          ...at,
          problem: `${task} has no \`**Risk:** High|Medium|Low. <reason>\` line`,
        });
      } else if (!TIERS.includes(risk[1] ?? "")) {
        found.push({
          ...at,
          problem: `${task}: risk tier \`${risk[1]}\` must be High, Medium or Low`,
        });
      } else if (!risk[2]?.trim()) {
        found.push({ ...at, problem: `${task}: the risk tier needs a reason after it` });
      }
    });
  }
  return found;
}

if (isMain(import.meta.url)) {
  const found = checkPlans(process.cwd());
  for (const f of found) console.error(formatFinding(f));
  if (found.length > 0) {
    console.error(`plans: ${found.length} problem(s)`);
    process.exit(1);
  }
  console.log("plans: ok");
}
