/**
 * Muted checks (#15): the one rule for whether a finding is muted, read from project.json's
 * `checks` (written only by the `muteCheck` and `unmuteCheck` operations). Live Checks uses it to
 * leave a muted finding out of its counts and rows; the agents' list (`kinetic validate`,
 * `inspect`, renders) keeps every finding and marks a muted one with its reason (`markMuted`), so
 * agents see it and respect it.
 *
 * A finding is muted when an entry names its check and its target:
 * - its clip (`checks.muted`, `{ check, clip, reason }`), for a warning or suggestion about a clip;
 * - else its component file (`checks.mutedFiles`, `{ check, file, reason }`), for a suggestion
 *   about a file, such as the "make it a prop" hint (`literal-in-draw`), which has no clip.
 * A check is named by its code; an extension's check by `<source id>/<code>` (`checkIdOf`), so an
 * extension's `offscreen` and the built-in one are muted apart. An error is never muted: muting
 * can't make a clip draw or a file load, so an error always counts.
 *
 * A muted entry whose clip is gone (a hand edit: removing a clip takes its entries out) is a
 * `muted-clip-gone` warning about that clip; it can't be muted, and Unmute on it takes that clip's
 * entries out (`goneClipTargets`). An entry no finding matches now is idle (`idleMutes`): Live
 * Checks lists it with the muted ones, so a check that comes back muted is never a surprise.
 */
import type { Problem } from "./problems.js";

/** What a finding needs for the rule: its severity, its check's code, and what it is about. */
export interface MutableFinding {
  readonly severity: Problem["severity"];
  readonly code?: string | undefined;
  readonly clip?: string | undefined;
  /** The project file it is about (a component's, `components/Title.ts`). */
  readonly file?: string | undefined;
  /** The id of the extension's check source that found it; absent for Kinetic's own checks. */
  readonly source?: string | undefined;
}

/** What one muted entry names: a check, and the clip or the component file it is muted for. */
export type MuteTarget =
  | { readonly check: string; readonly clip: string }
  | { readonly check: string; readonly file: string };

export interface MuteEntry {
  readonly target: MuteTarget;
  readonly reason: string;
}

/** The code of the warning about entries whose clip is gone (validation reports it). */
export const MUTED_CLIP_GONE = "muted-clip-gone" satisfies Problem["code"];

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The muted entries of a document, both lists, the ones that can't be read left out (the
    validation reports a broken `checks` member on its own). */
export function muteEntries(doc: unknown): MuteEntry[] {
  if (!isObj(doc) || !isObj(doc.checks)) return [];
  const out: MuteEntry[] = [];
  const list = (name: string) => {
    const v = (doc.checks as Record<string, unknown>)[name];
    return Array.isArray(v) ? v.filter(isObj) : [];
  };
  for (const e of list("muted"))
    if (typeof e.check === "string" && typeof e.clip === "string" && typeof e.reason === "string")
      out.push({ target: { check: e.check, clip: e.clip }, reason: e.reason });
  for (const e of list("mutedFiles"))
    if (typeof e.check === "string" && typeof e.file === "string" && typeof e.reason === "string")
      out.push({ target: { check: e.check, file: e.file }, reason: e.reason });
  return out;
}

/** The check id an entry names for the finding: its code, or `<source>/<code>` for an extension's. */
export function checkIdOf(f: MutableFinding): string | undefined {
  if (f.code === undefined) return undefined;
  return f.source === undefined ? f.code : `${f.source}/${f.code}`;
}

/** What muting the finding would name, or undefined when it can't be muted. */
export function muteTargetOf(f: MutableFinding): MuteTarget | undefined {
  const check = checkIdOf(f);
  if (f.severity === "error" || check === undefined || f.code === MUTED_CLIP_GONE) return undefined;
  if (f.clip !== undefined) return { check, clip: f.clip };
  if (f.severity === "suggestion" && f.file !== undefined) return { check, file: f.file };
  return undefined;
}

/** Whether the finding can be muted (`muteTargetOf`). */
export const canMute = (f: MutableFinding): boolean => muteTargetOf(f) !== undefined;

/** Whether two targets name the same check for the same clip or file. */
export function sameTarget(a: MuteTarget, b: MuteTarget): boolean {
  if (a.check !== b.check) return false;
  return "clip" in a ? "clip" in b && a.clip === b.clip : "file" in b && a.file === b.file;
}

/** The reason the finding is muted, or undefined when it isn't. */
export function mutedReason(doc: unknown, f: MutableFinding): string | undefined {
  const t = muteTargetOf(f);
  if (t === undefined) return undefined;
  return muteEntries(doc).find((e) => sameTarget(e.target, t))?.reason;
}

/** For the `muted-clip-gone` warning about a clip: the entries Unmute takes out; else none. */
export function goneClipTargets(doc: unknown, f: MutableFinding): MuteTarget[] {
  if (f.code !== MUTED_CLIP_GONE || f.clip === undefined) return [];
  return muteEntries(doc)
    .map((e) => e.target)
    .filter((t) => "clip" in t && t.clip === f.clip);
}

/**
 * The entries no finding of `findings` matches now, in order: their check reports nothing for
 * their clip or file. An entry of a clip that is gone is left out: its `muted-clip-gone` warning
 * says so already.
 */
export function idleMutes(doc: unknown, findings: readonly MutableFinding[]): MuteEntry[] {
  const entries = muteEntries(doc);
  if (entries.length === 0) return [];
  const gone = new Set(
    findings.filter((f) => f.code === MUTED_CLIP_GONE && f.clip !== undefined).map((f) => f.clip),
  );
  const firing = findings.map(muteTargetOf).filter((t) => t !== undefined);
  return entries.filter(
    (e) =>
      !("clip" in e.target && gone.has(e.target.clip)) &&
      !firing.some((t) => sameTarget(t, e.target)),
  );
}

/** Every finding, in order, a muted one marked `muted: { reason }`; the same array when none is. */
export function markMuted(problems: Problem[], doc: unknown): Problem[] {
  if (muteEntries(doc).length === 0) return problems;
  let changed = false;
  const out = problems.map((p) => {
    const reason = mutedReason(doc, {
      severity: p.severity,
      code: p.code,
      clip: p.clipId,
      file: p.file,
    });
    if (reason === undefined) return p;
    changed = true;
    return { ...p, muted: { reason } };
  });
  return changed ? out : problems;
}
