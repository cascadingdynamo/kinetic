/**
 * Output keeps the history of the user's own code and project errors. Live Checks shows what is
 * wrong right now; this writes one Output line when an error first appears and none while it
 * stays, so a clip that fails on every frame is one line, not hundreds. Fixed and back again
 * counts as new. These copies don't count toward Output's unseen-errors badge: the Live Checks
 * badge already shows them.
 */
import { listChecks, subscribeChecks } from "../checks/registry.js";
import { appendOutput } from "./log.js";

const SOURCES = new Set(["checks.project", "checks.clips"]);

export function watchChecksForOutput(): () => void {
  let seen = new Set<string>();
  const check = () => {
    const now = new Set<string>();
    for (const p of listChecks()) {
      if (p.severity !== "error" || !SOURCES.has(p.sourceId)) continue;
      const key = `${p.sourceId}|${p.group?.id ?? ""}|${p.code ?? ""}|${p.message}`;
      now.add(key);
      if (seen.has(key)) continue;
      appendOutput(
        {
          level: "error",
          source: p.group?.id ?? "Project",
          text: p.message,
          ...(p.where ? { detail: p.where } : {}),
        },
        { unseen: false },
      );
    }
    seen = now;
  };
  check();
  return subscribeChecks(check);
}
