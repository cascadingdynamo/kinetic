/**
 * A clip's on/off and colour label as edits (plan Task 37; #56, #57): the one place that turns a
 * wish ("these clips off", "these clips teal") into `setClipMeta` calls, for the Timeline's
 * commands and the Inspector's Clip section alike. A call only for a clip that changes; the
 * caller writes them as one batch (one history entry).
 */
import { CLIP_LABELS, type ClipLabel, type OperationCall } from "@kinetic/project";

/** What these edits read of a clip. */
export interface ClipMeta {
  id: string;
  enabled: boolean;
  label?: ClipLabel;
}

const LABELS: ReadonlySet<unknown> = new Set(CLIP_LABELS);

/** A clip's on/off and label from its document object (a label off the list reads as none). */
export function clipMetaOf(clip: Readonly<Record<string, unknown>> & { id: string }): ClipMeta {
  return {
    id: clip.id,
    enabled: clip.enabled !== false,
    ...(LABELS.has(clip.label) ? { label: clip.label as ClipLabel } : {}),
  };
}

const meta = (clip: string, p: Record<string, unknown>): OperationCall => ({
  type: "setClipMeta",
  payload: { clip, ...p },
});

/** Each clip that isn't already so, on or off. */
export function enabledCalls(clips: readonly ClipMeta[], on: boolean): OperationCall[] {
  return clips.filter((c) => c.enabled !== on).map((c) => meta(c.id, { enabled: on }));
}

/** Whether every clip is on (Turn Clips Off/On then turns them off). */
export function allEnabled(clips: readonly ClipMeta[]): boolean {
  return clips.every((c) => c.enabled);
}

/** Off when all are on, else all on: a mix goes on, the one rule of the Inspector's mixed switch
    (the kit Toggle) and Shift+E (Turn Clips Off/On). */
export function toggleEnabledCalls(clips: readonly ClipMeta[]): OperationCall[] {
  return enabledCalls(clips, !allEnabled(clips));
}

/** The label on each clip that has another; null takes it off. */
export function labelCalls(clips: readonly ClipMeta[], label: ClipLabel | null): OperationCall[] {
  return clips.filter((c) => (c.label ?? null) !== label).map((c) => meta(c.id, { label }));
}

/** On/off as a selection shows it: the first clip's, mixed when they differ. */
export function enabledState(clips: readonly ClipMeta[]): { on: boolean; mixed: boolean } {
  const on = clips[0]?.enabled ?? true;
  return { on, mixed: clips.some((c) => c.enabled !== on) };
}

/** The label a selection shows: the common one (null: none), or mixed. */
export function labelState(clips: readonly ClipMeta[]): {
  label: ClipLabel | null;
  mixed: boolean;
} {
  const first = clips[0]?.label ?? null;
  const mixed = clips.some((c) => (c.label ?? null) !== first);
  return { label: mixed ? null : first, mixed };
}
