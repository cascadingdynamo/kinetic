/** Timeline keys (Task 34). A gesture and its typed twin share the same starting
    keys. Each preview is relative to that snapshot, never the preceding preview. */
import { EASING_NAMES, type EasingName } from "@kinetic/engine";
import type { OperationCall, SetKeyframePayload } from "@kinetic/project";
import { isAnimated, keysOf, type StoredKey, valueIn } from "../../../editing/keyframes.js";
import { selectedClips } from "../../../editing/selected-clips.js";
import type { KeyMark, TimelineModel } from "./model.js";

interface Target {
  clip: string;
  path: readonly string[];
  key: StoredKey;
  /** Only stationary keys in this value can block the target frame. */
  occupied: ReadonlyMap<number, string>;
}

export interface KeyEdit {
  pressed: Target;
  /** Earliest first. */
  group: readonly Target[];
}

/** Resolve once on press. A stale or ambiguous selection cancels the entire edit.
    Keep locked tracks in the batch so the shared operation refusal cues the lock. */
export function resolveKeyEdit(
  model: TimelineModel,
  doc: unknown,
  pressed: string,
  selected: readonly string[],
): KeyEdit | null {
  const wanted = new Set(selected.includes(pressed) ? selected : [pressed]);
  const rows = new Map<string, Map<number, KeyMark[]>>();
  for (const box of model.clips.values()) {
    for (const mark of box.trimmedKeys ? box.keys.concat(box.trimmedKeys) : box.keys) {
      if (!wanted.has(mark.id)) continue;
      const byRow = rows.get(box.id) ?? new Map<number, KeyMark[]>();
      const marks = byRow.get(mark.row) ?? [];
      marks.push(mark);
      byRow.set(mark.row, marks);
      rows.set(box.id, byRow);
    }
  }
  const targets = new Map<string, Target>();
  for (const { clip } of selectedClips(doc, [...rows.keys()])) {
    const box = model.clips.get(clip.id);
    for (const [row, marks] of rows.get(clip.id) ?? []) {
      const path = box?.rows[row];
      if (!path) return null;
      const raw = valueIn(clip, path);
      if (!isAnimated(raw)) return null;
      // The model omits keys outside the clip. Those still own their frames.
      const occupied = new Map<number, string>();
      const at = new Map<string, StoredKey>();
      for (const key of keysOf(raw)) {
        if (typeof key.id !== "string" || !key.id || at.has(key.id)) return null;
        at.set(key.id, key);
        if (!wanted.has(key.id)) occupied.set(key.frame, key.id);
      }
      for (const mark of marks) {
        const key = at.get(mark.id);
        if (!key || key.frame !== mark.frame || targets.has(mark.id)) return null;
        targets.set(mark.id, { clip: clip.id, path, key, occupied });
      }
    }
  }
  const anchor = targets.get(pressed);
  if (!anchor || targets.size !== wanted.size) return null;
  return {
    pressed: anchor,
    group: [...targets.values()].sort((a, b) => a.key.frame - b.key.frame),
  };
}

/** Main can echo a saved project while its key menu is open. A new object
    alone says nothing changed. Check exactly what the pending calls depend on,
    including collision slots beyond the trim, once per affected row. */
export function keyEditIsCurrent(edit: KeyEdit, model: TimelineModel, doc: unknown): boolean {
  const next = resolveKeyEdit(
    model,
    doc,
    edit.pressed.key.id,
    edit.group.map((t) => t.key.id),
  );
  if (!next) return false;
  const checked = new Set<ReadonlyMap<number, string>>();
  return edit.group.every(({ clip, path, key, occupied }, i) => {
    const other = next.group[i];
    if (
      !other ||
      clip !== other.clip ||
      JSON.stringify(path) !== JSON.stringify(other.path) ||
      key.id !== other.key.id ||
      key.frame !== other.key.frame ||
      JSON.stringify(key.value) !== JSON.stringify(other.key.value) ||
      JSON.stringify(key.easing) !== JSON.stringify(other.key.easing)
    )
      return false;
    if (checked.has(occupied)) return true;
    checked.add(occupied);
    if (occupied.size !== other.occupied.size) return false;
    for (const [frame, id] of occupied) if (other.occupied.get(frame) !== id) return false;
    return true;
  });
}

/** Always change an existing key by id. Omitting easing preserves even a custom curve. */
function change(target: Target, frame: number, easing?: EasingName | null): OperationCall {
  const { clip, path, key } = target;
  const payload: SetKeyframePayload = {
    clip,
    path: [...path],
    key: key.id,
    frame,
    value: key.value,
    ...(easing !== undefined ? { easing } : {}),
  };
  return { type: "setKeyframe", payload };
}

export interface KeyMove {
  delta: number;
  calls: OperationCall[];
  /** The stationary key blocking the group. A blocked move writes nothing. */
  collision?: string;
  collisionClip?: string;
}

/** The requested frame is the pressed key's absolute project frame. Move the
    leading key first, freeing its old frame before a neighbour lands there. */
export function moveKeys(edit: KeyEdit, frame: number): KeyMove {
  const first = edit.group[0];
  const last = edit.group.at(-1);
  if (!first || !last || !Number.isFinite(frame)) return { delta: 0, calls: [] };
  const delta = Math.max(-first.key.frame, Math.round(frame - edit.pressed.key.frame));
  if (!delta || !Number.isSafeInteger(last.key.frame + delta)) return { delta: 0, calls: [] };
  const calls: OperationCall[] = [];
  for (const target of delta > 0 ? [...edit.group].reverse() : edit.group) {
    const to = target.key.frame + delta;
    const collision = target.occupied.get(to);
    if (collision !== undefined)
      return { delta: 0, calls: [], collision, collisionClip: target.clip };
    calls.push(change(target, to));
  }
  return { delta, calls };
}

const common: readonly EasingName[] = [
  "linear",
  "easeInCubic",
  "easeOutCubic",
  "easeInOutCubic",
  "hold",
];
const more = EASING_NAMES.filter((name) => !common.includes(name));

/** The key menu translates these names. Custom is a checked state only. */
export function easingChoices(
  edit: KeyEdit,
  discrete: boolean,
): {
  common: readonly EasingName[];
  more: readonly EasingName[];
  checked: EasingName | "custom";
} {
  if (discrete) return { common: ["hold"], more: [], checked: "hold" };
  const easing = edit.pressed.key.easing ?? "linear";
  return { common, more, checked: typeof easing === "string" ? easing : "custom" };
}

/** A preset changes only the segment leaving the pressed key. */
export function easingCalls(edit: KeyEdit, name: EasingName, discrete: boolean): OperationCall[] {
  if (discrete || easingChoices(edit, discrete).checked === name) return [];
  return [change(edit.pressed, edit.pressed.key.frame, name === "linear" ? null : name)];
}
