/**
 * One result shape for every successful edit (Task 47): `kinetic apply --json` now; the extension
 * API (Task 30) and MCP later give the same.
 *
 * - `applied`: how many calls ran.
 * - `changed`: the clips, tracks, assets, modifiers and markers that were there before and that the change
 *   touched, removed ones included, by id and name (a clip's, track's or marker's `name`, an asset's path, a
 *   modifier's type; else the id), in document order.
 * - `created`: the ones it made, so an agent learns the ids Kinetic made up.
 * - `verify`: how to check it (`Verify`), from the operations' `about.verify` and the change's
 *   scope (`touchedScope`): an operation's kind is the most it can need; the scope lowers it (a
 *   rename under setClipMeta's "frames" draws nothing) and names the frames. An asset's new file
 *   shows in the clips that use it.
 * - `warnings`: validation warnings the change added (not those that were there).
 */

import { quoted, type Sentence, say } from "@kinetic/engine";
import { type FrameRange, touchedScope } from "./frame-ranges.js";
import { registryOf } from "./operations/clips.js";
import { clipsByAsset } from "./operations/clips-by-asset.js";
import type { OperationContext } from "./operations/context.js";
import { getOperation } from "./operations/registry.js";
import type { OperationCall, ProjectDoc, VerifyKind } from "./operations/types.js";
import { type Touched, touchedValues } from "./touched.js";
import { validateProject } from "./validate.js";

/** How to check a change: nothing, these frames, the whole project, or a read back. */
export type Verify =
  | { kind: "none" }
  | { kind: "frames"; ranges: FrameRange[] }
  | {
      kind: "project";
      /** Why every frame may look different, in a sentence. */
      why: string;
      /** The frames known to change, left out when there are none: look at these first. */
      ranges?: FrameRange[];
    }
  | { kind: "read" };

export interface Named {
  id: string;
  name: string;
}

export interface ChangeResult {
  applied: number;
  changed: Named[];
  created: Named[];
  verify: Verify;
  warnings: Sentence[];
}

type Obj = Record<string, unknown>;
type Value = Exclude<Touched, { file: string }>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const RANK: Record<VerifyKind, number> = { none: 0, read: 1, frames: 2, project: 3 };

interface Thing extends Named {
  /** How touched values name it: a clip by id; else the path it sits at. */
  clip?: string;
  path: string[];
}

/** Every clip, track, asset, modifier and marker, in document order. */
function thingsOf(doc: ProjectDoc): Thing[] {
  const out: Thing[] = [];
  const text = (v: unknown, fallback: string) => (typeof v === "string" && v !== "" ? v : fallback);
  for (const a of Array.isArray(doc.assets) ? doc.assets : [])
    if (isObj(a) && typeof a.id === "string")
      out.push({ id: a.id, name: text(a.path, a.id), path: ["assets", a.id] });
  for (const m of Array.isArray(doc.markers) ? doc.markers : [])
    if (isObj(m) && typeof m.id === "string")
      out.push({ id: m.id, name: text(m.name, m.id), path: ["markers", m.id] });
  for (const t of Array.isArray(doc.tracks) ? doc.tracks : []) {
    if (!isObj(t) || typeof t.id !== "string") continue;
    out.push({ id: t.id, name: text(t.name, t.id), path: ["tracks", t.id] });
    for (const c of Array.isArray(t.clips) ? t.clips : []) {
      if (!isObj(c) || typeof c.id !== "string") continue;
      out.push({ id: c.id, name: text(c.name, c.id), clip: c.id, path: [] });
      for (const m of Array.isArray(c.modifiers) ? c.modifiers : [])
        if (isObj(m) && typeof m.id === "string")
          out.push({ id: m.id, name: text(m.type, m.id), clip: c.id, path: ["modifiers", m.id] });
    }
  }
  return out;
}

/** True when `t`, of the same clip or of none, is a value of `thing` (a track's own members, not
    its clips). */
function touches(thing: Thing, t: Value): boolean {
  if (thing.path.length > t.path.length) return false;
  if (!thing.path.every((k, i) => t.path[i] === k)) return false;
  return !(thing.clip === undefined && thing.path[0] === "tracks" && t.path[2] === "clips");
}

/** The validation warnings of `doc`, each as one line naming its clip; an unknown component too, an
    error no change is refused for, once the project's own are known. */
function warningsOf(doc: ProjectDoc, ctx: OperationContext): Sentence[] {
  return validateProject(doc, registryOf(ctx), ctx.modifiers)
    .problems.filter(
      (p) =>
        p.severity === "warning" || (p.code === "unknown-component" && ctx.components !== null),
    )
    .map((p) => (p.clipId !== undefined ? say`Clip ${quoted(p.clipId)}: ${p.message}` : p.message));
}

/**
 * How to check the change, from the calls' kinds and where it can show. The scope narrows a
 * "frames" kind (to its ranges, to "read" or "none") and can also raise it to "project", when a
 * frames operation turned out to change the settings. "project" keeps the frames it names.
 */
export function verifyOf(
  before: ProjectDoc,
  after: ProjectDoc,
  calls: readonly OperationCall[],
  touched: readonly Touched[],
): Verify {
  if (touched.length === 0) return { kind: "none" };
  // an operation without an about (internal) may need anything
  const most = calls.reduce<VerifyKind>((k, c) => {
    const own = getOperation(c.type)?.about?.verify.kind ?? "project";
    return RANK[own] > RANK[k] ? own : k;
  }, "none");
  if (most === "none" || most === "read") return { kind: most };
  const { ranges, ...scope } = touchedScope(before, after, touched);
  // or raised: what changed shows on every frame
  if (most === "project" || scope.project) {
    const abouts = calls.map((c) => getOperation(c.type)?.about?.verify);
    const why =
      abouts.find((v) => v?.kind === "project")?.why ??
      "Every frame can change: render across the project.";
    return { kind: "project", why, ...(ranges.length > 0 ? { ranges } : {}) };
  }
  if (ranges.length > 0) return { kind: "frames", ranges };
  return { kind: scope.read ? "read" : "none" };
}

/**
 * The result of `calls`, which made `after` from `before`. `touched`: what they touched, when
 * the caller has it (else worked out here). `ctx`: the component table, for the warnings.
 */
export function changeResult(
  before: ProjectDoc,
  after: ProjectDoc,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  touched: readonly Touched[] = touchedValues(before, after),
): ChangeResult {
  const was = thingsOf(before);
  const now = thingsOf(after);
  const wasIds = new Set(was.map((x) => x.id));
  const nowById = new Map(now.map((x) => [x.id, x]));
  const name = (x: Thing): Named => ({ id: x.id, name: x.name });
  // past its limit `touched` is the whole project: here each value counts
  const values = touched.some((t) => !("file" in t) && t.clip === undefined && t.path.length === 0)
    ? touchedValues(before, after, Number.POSITIVE_INFINITY)
    : touched;
  const byClip = Map.groupBy(
    values.filter((t): t is Value => !("file" in t)),
    (t) => t.clip,
  );
  const changed = was
    .filter((x) => !nowById.has(x.id) || byClip.get(x.clip)?.some((t) => touches(x, t)))
    .map((x) => name(nowById.get(x.id) ?? x));
  const created = now.filter((x) => !wasIds.has(x.id)).map(name);
  const relinked = new Set(
    values.flatMap((t) =>
      !("file" in t) && t.path[0] === "assets" && t.path[2] === "path" ? t.path[1] : [],
    ),
  );
  const users = relinked.size === 0 ? [] : [...clipsByAsset(after, ctx)];
  const showing = users.flatMap(([asset, clips]) =>
    relinked.has(asset) ? clips.map((clip) => ({ clip, path: ["props"] })) : [],
  );
  const had = new Set(touched.length === 0 ? [] : warningsOf(before, ctx));
  const warnings = touched.length === 0 ? [] : warningsOf(after, ctx).filter((w) => !had.has(w));
  return {
    applied: calls.length,
    changed,
    created,
    verify: verifyOf(before, after, calls, [...values, ...showing]),
    warnings,
  };
}
