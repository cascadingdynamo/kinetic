/**
 * The check-source registry: everything the Live Checks panel and the status count show comes from
 * a source registered here (through the extension API's `registerCheckSource`). Sources are read
 * lazily: one reporting a change only bumps the version; `get()` runs on the next read.
 *
 * Muted checks (#15) are the one rule of `@kinetic/project`'s muted.ts applied to the open
 * document's `checks`: a muted entry carries its reason and is left out of the counts. A check of
 * Kinetic's own (a source of the "checks" owner) is named by its code; an extension's by
 * `<source id>/<code>`, so the two are muted apart. Each entry carries its check's name, from its
 * source's `titleOf` (`title`: what the UI names the check by, never the code), what Mute would
 * name (`mute`; only a titled check can be muted) and what Unmute takes out (`unmute`). An entry
 * of `checks` that no check reports is listed too, muted and idle, so a check that comes back
 * muted is never a surprise; but only once the project's first full check pass is in
 * (`checksSettled`), since before it a check simply hasn't reported yet.
 */
import {
  goneClipTargets,
  idleMutes,
  type MutableFinding,
  type MuteEntry,
  type MuteTarget,
  mutedReason,
  muteTargetOf,
} from "@kinetic/project";
import { t, userText } from "../../shared/strings/index.js";
import type {
  ApiCheck,
  ApiCheckCounts,
  ApiCheckKind,
  ApiCheckSource,
} from "../extension-api/index.js";
import { reportSourceFailed, sourceSet } from "../source-set.js";
import { useStore } from "../store.js";

export type CheckEntry = ApiCheck & {
  readonly sourceId: string;
  /** The check's name, from its source (`titleOf`): what the UI calls it. */
  readonly title?: string;
  /** The user's reason when it is muted (project.json `checks`). */
  readonly muted?: string;
  /** What Mute names for it: a warning or suggestion about a clip, or a suggestion about a
      component file, that isn't muted yet. */
  readonly mute?: MuteTarget;
  /** What Unmute takes out: its own entry when muted, or the entries of a clip that is gone. */
  readonly unmute?: readonly MuteTarget[];
  /** A muted entry that no check reports now. Its severity is a placeholder (no check reported
      one to know): Live Checks shows it as muted and its filters ignore the severity. */
  readonly idle?: true;
};

/** The source id of the idle muted entries (`idleEntry`). */
export const IDLE_SOURCE = "checks.muted";

/** Kinetic's own sources (registered by the "checks" owner) name a check by its code alone. */
const ownSource = (id: string) => id.startsWith("checks.");

const KINDS: readonly ApiCheckKind[] = ["project", "code", "design"];

/** The open document's `checks` member: what muting reads (its identity changes with it). */
const mutesOf = (): unknown => {
  const doc = useStore.getState().project?.load.project as { checks?: unknown } | undefined;
  return doc?.checks;
};

/** Whether the open project's first full check pass is in (until then nothing is idle). */
const settled = () => useStore.getState().checksSettled;

const sources = sourceSet<ApiCheckSource>("Check source", "checks");

/** A source's name for its check `code`, or undefined (none, junk, or a `titleOf` that throws). */
function titleIn(s: ApiCheckSource | undefined, code: string | undefined): string | undefined {
  if (!s || code === undefined || !s.titleOf) return undefined;
  try {
    const v: unknown = s.titleOf(code);
    return typeof v === "string" && v.trim() !== "" ? v : undefined;
  } catch {
    reportSourceFailed("check source titleOf failed", { source: s.id });
    return undefined;
  }
}

/** The name of the check a muted entry names: an extension's by `<source id>/<code>`, Kinetic's
    own by its code (the first of its sources that names it). */
export function titleOfCheck(check: string): string | undefined {
  const slash = check.indexOf("/");
  const list = sources.list();
  if (slash >= 0)
    return titleIn(
      list.find((s) => s.id === check.slice(0, slash)),
      check.slice(slash + 1),
    );
  for (const s of list) {
    const title = ownSource(s.id) ? titleIn(s, check) : undefined;
    if (title !== undefined) return title;
  }
  return undefined;
}

/** Registers a source; returns a function that removes it (a no-op once it is gone). A source
    whose subscribe throws is never half-registered (`sourceSet`). */
export function registerCheckSource(s: ApiCheckSource): () => void {
  return sources.register(s);
}

/**
 * One check as a copy: each field read once and typed (a getter can't pass the check and then
 * hand over something else), or null when it isn't a check.
 */
function checkOf(p: unknown): ApiCheck | null {
  if (typeof p !== "object" || p === null) return null;
  const { severity, message, code, where, group, open, clip, file, kind } = p as Record<
    string,
    unknown
  >;
  if (severity !== "error" && severity !== "warning" && severity !== "suggestion") return null;
  if (typeof message !== "string") return null;
  if (code !== undefined && typeof code !== "string") return null;
  if (where !== undefined && typeof where !== "string") return null;
  if (open !== undefined && typeof open !== "function") return null;
  if (clip !== undefined && typeof clip !== "string") return null;
  if (file !== undefined && typeof file !== "string") return null;
  if (kind !== undefined && !KINDS.includes(kind as ApiCheckKind)) return null;
  let g: { id: string; title: string } | undefined;
  if (group !== undefined) {
    if (typeof group !== "object" || group === null) return null;
    const { id, title } = group as Record<string, unknown>;
    if (typeof id !== "string" || typeof title !== "string") return null;
    g = { id, title };
  }
  return {
    severity,
    message,
    ...(code !== undefined ? { code } : {}),
    ...(where !== undefined ? { where } : {}),
    ...(g ? { group: g } : {}),
    ...(clip !== undefined ? { clip } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(kind !== undefined ? { kind: kind as ApiCheckKind } : {}),
    ...(open !== undefined ? { open: open as () => void } : {}),
  };
}

/** A source's checks; one that throws or returns junk counts as none (logged once per version,
    since the list is cached per version). */
function read(s: ApiCheckSource): readonly ApiCheck[] {
  try {
    const list: unknown = s.get();
    if (Array.isArray(list)) {
      const checks = list.map(checkOf);
      if (checks.every((c) => c !== null)) return checks as ApiCheck[];
    }
  } catch {
    // reported below, like junk
  }
  reportSourceFailed("check source failed", { source: s.id });
  return [];
}

let cache:
  | {
      version: number;
      mutes: unknown;
      settled: boolean;
      list: readonly CheckEntry[];
      counts: ApiCheckCounts;
    }
  | undefined;

function current() {
  const version = sources.version();
  const mutes = mutesOf();
  const ready = settled();
  if (cache?.version === version && cache.mutes === mutes && cache.settled === ready) return cache;
  const doc = { checks: mutes };
  const found = sources
    .list()
    .flatMap((s) => read(s).map((p) => ({ p, s, f: findingOf(p, s.id) })));
  const list = found.map(({ p, s, f }): CheckEntry => {
    const target = muteTargetOf(f);
    const muted = mutedReason(doc, f);
    const unmute = muted !== undefined && target ? [target] : goneClipTargets(doc, f);
    const title = titleIn(s, p.code);
    return {
      ...p,
      sourceId: s.id,
      ...(title !== undefined ? { title } : {}),
      // Mute names the check: a check with no name can't be muted from here
      ...(muted !== undefined ? { muted } : target && title !== undefined ? { mute: target } : {}),
      ...(unmute.length > 0 ? { unmute } : {}),
    };
  });
  if (ready)
    list.push(
      ...idleMutes(
        doc,
        found.map((x) => x.f),
      ).map(idleEntry),
    );
  const n: Record<ApiCheck["severity"], number> = { error: 0, warning: 0, suggestion: 0 };
  for (const p of list) if (p.muted === undefined) n[p.severity]++;
  const counts = { errors: n.error, warnings: n.warning, suggestions: n.suggestion };
  cache = { version, mutes, settled: ready, list, counts };
  return cache;
}

/** What the mute rule reads of a source's check. */
const findingOf = (p: ApiCheck, sourceId: string): MutableFinding => ({
  severity: p.severity,
  code: p.code,
  clip: p.clip,
  file: p.file,
  ...(ownSource(sourceId) ? {} : { source: sourceId }),
});

/** A muted entry no check reports now: listed with the muted ones (the Muted filter), with Unmute.
    Named by its check's title; a check no registered source names is "the muted check". Its
    severity is a placeholder (`idle`), and a clip's entry has no kind (a file's is code). */
function idleEntry(e: MuteEntry): CheckEntry {
  const title = titleOfCheck(e.target.check);
  const check = userText(title ?? "");
  const about =
    "clip" in e.target
      ? {
          message:
            title !== undefined
              ? t("checks.idle.clip", { check, clip: userText(e.target.clip) })
              : t("checks.idle.clipUntitled", { clip: userText(e.target.clip) }),
          clip: e.target.clip,
        }
      : {
          message:
            title !== undefined
              ? t("checks.idle.file", { check, file: userText(e.target.file) })
              : t("checks.idle.fileUntitled", { file: userText(e.target.file) }),
          file: e.target.file,
          kind: "code" as const,
        };
  return {
    ...about,
    severity: "suggestion",
    code: e.target.check,
    ...(title !== undefined ? { title } : {}),
    sourceId: IDLE_SOURCE,
    muted: e.reason,
    unmute: [e.target],
    idle: true,
  };
}

/** The ids of the registered sources. */
export function checkSourceIds(): string[] {
  return sources.list().map((s) => s.id);
}

/** Every source's checks, in registration order. The same array while nothing changed. */
export function listChecks(): readonly CheckEntry[] {
  return current().list;
}

/** The same object while nothing changed. */
export function checkCounts(): ApiCheckCounts {
  return current().counts;
}

/** Subscribes to registrations, source changes, the open document's muted checks and its first
    full check pass (for useSyncExternalStore). */
export function subscribeChecks(l: () => void): () => void {
  const offSources = sources.subscribe(l);
  let last = mutesOf();
  let lastSettled = settled();
  const offMutes = useStore.subscribe(() => {
    const now = mutesOf();
    const ready = settled();
    if (now === last && ready === lastSettled) return;
    last = now;
    lastSettled = ready;
    l();
  });
  return () => {
    offSources();
    offMutes();
  };
}
export function getChecksVersion(): number {
  return sources.version();
}
