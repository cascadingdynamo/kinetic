/**
 * Output keeps the history of the user's own code and project errors. Live Checks shows what is
 * wrong right now; this writes one Output line when an error first appears and none while it
 * stays, so a clip that fails on every frame is one line, not hundreds. Fixed and back again
 * counts as new. A project error's copy doesn't count toward Output's unseen-errors badge: the
 * Live Checks badge shows it while it lasts. A clip error's does: it is gone from Live Checks once
 * the frame moves on, so Output is where it stays.
 */
import { parseOutputLine } from "../../shared/output-entry.js";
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
        { unseen: p.sourceId !== "checks.project" },
      );
    }
    seen = now;
  };
  check();
  return subscribeChecks(check);
}

/** Appends the lines main sends (a snapshot that wasn't taken); one that isn't a line is dropped. */
export function watchMainForOutput(): () => void {
  return (
    window.kinetic.output.onLine?.((v) => {
      const line = parseOutputLine(v);
      if (line) appendOutput(line);
    }) ?? (() => {})
  );
}
