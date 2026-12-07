/**
 * Muted checks (#15): the one rule for whether a finding is muted, read from project.json's
 * `checks.muted` (written only by the `muteCheck` and `unmuteCheck` operations). Live Checks uses
 * it to leave a muted finding out of its counts and rows; the agents' list (`kinetic validate`,
 * `inspect`, renders) keeps every finding and marks a muted one with its reason (`markMuted`), so
 * agents see it and respect it.
 *
 * A finding is muted when an entry names its check (the finding's code) and its clip. An error is
 * never muted: muting can't make a clip draw or a file load, so an error always counts.
 */
import type { Problem } from "./problems.js";

/** What a finding needs for the rule: its severity, its check's id and the clip it is about. */
export interface MutableFinding {
  readonly severity: "error" | "warning" | "suggestion";
  readonly code?: string | undefined;
  readonly clip?: string | undefined;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The muted entries of a document, or none when it has none or they can't be read (the
    validation reports a broken `checks` member on its own). */
function entries(doc: unknown): readonly Record<string, unknown>[] {
  if (!isObj(doc) || !isObj(doc.checks) || !Array.isArray(doc.checks.muted)) return [];
  return doc.checks.muted.filter(isObj);
}

/** Whether the finding can be muted: a warning or suggestion with a check id and a clip. */
export function canMute(f: MutableFinding): f is MutableFinding & { code: string; clip: string } {
  return f.severity !== "error" && f.code !== undefined && f.clip !== undefined;
}

/** The reason the finding is muted for its clip, or undefined when it isn't. */
export function mutedReason(doc: unknown, f: MutableFinding): string | undefined {
  if (!canMute(f)) return undefined;
  const m = entries(doc).find((e) => e.check === f.code && e.clip === f.clip);
  return typeof m?.reason === "string" ? m.reason : undefined;
}

/** Every finding, in order, a muted one marked `muted: { reason }`; the same array when none is. */
export function markMuted(problems: Problem[], doc: unknown): Problem[] {
  if (entries(doc).length === 0) return problems;
  let changed = false;
  const out = problems.map((p) => {
    const reason = mutedReason(doc, { severity: p.severity, code: p.code, clip: p.clipId });
    if (reason === undefined) return p;
    changed = true;
    return { ...p, muted: { reason } };
  });
  return changed ? out : problems;
}
