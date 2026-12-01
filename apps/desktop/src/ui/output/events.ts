/**
 * Output keeps the history of the user's own code and project errors. Problems shows what is
 * wrong right now; this writes one Output line when an error first appears and none while it
 * stays, so a clip that fails on every frame is one line, not hundreds. Fixed and back again
 * counts as new.
 */
import { listProblems, subscribeProblems } from "../problems/registry.js";
import { appendOutput } from "./log.js";

const SOURCES = new Set(["problems.project", "problems.clips"]);

export function watchProblemsForOutput(): () => void {
  let seen = new Set<string>();
  const check = () => {
    const now = new Set<string>();
    for (const p of listProblems()) {
      if (p.severity !== "error" || !SOURCES.has(p.sourceId)) continue;
      const key = `${p.sourceId}|${p.group?.id ?? ""}|${p.code ?? ""}|${p.message}`;
      now.add(key);
      if (seen.has(key)) continue;
      appendOutput({
        level: "error",
        source: p.group?.id ?? "Project",
        text: p.message,
        ...(p.where ? { detail: p.where } : {}),
      });
    }
    seen = now;
  };
  check();
  return subscribeProblems(check);
}
