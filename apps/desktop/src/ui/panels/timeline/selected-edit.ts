/**
 * An edit of the selected clips as a command (plan Tasks 28, 37 and 38): the one builder for every
 * Timeline command that turns the selection into operation calls. It reads the selected clips the
 * model shows (in selection order), asks the edit for its calls, and writes them as one batch (one
 * history entry; none when nothing would change). It needs a project and a selection, never the
 * panel (a closed panel stays closed).
 */
import type { OperationCall } from "@kinetic/project";
import type { Command } from "../../commands/registry.js";
import { applyBatch, endGestureFirst } from "../../history.js";
import type { Text } from "../../look/kit/text.js";
import { useStore } from "../../store.js";
import type { ClipBox, TimelineModel } from "./model/model.js";
import { currentTimelineModel } from "./use-model.js";

/** The selected clips the model shows, in selection order. */
export function selectedBoxes(m: TimelineModel): ClipBox[] {
  return useStore.getState().selection.clips.flatMap((id) => {
    const c = m.clips.get(id);
    return c ? [c] : [];
  });
}

/** Writes `calls` as one entry (joined to the last one with the same `merge`); nothing when
    there are none. */
export function writeCalls(
  calls: readonly (OperationCall | null)[],
  merge?: string,
): Promise<void> {
  const real = calls.filter((c): c is OperationCall => c !== null);
  if (real.length === 0) return Promise.resolve();
  return applyBatch(real, { by: "you", ...(merge ? { merge } : {}) }).then(() => {});
}

export interface SelectedEdit {
  id: string;
  shortcut?: string;
  titleOf: () => string;
  doesOf: () => Text<"description">;
  /** Whether it can run on these clips; default: any clip selected. */
  when?: (clips: readonly ClipBox[], m: TimelineModel) => boolean;
  /** Its calls for these clips (null: a clip it leaves as it is). */
  calls: (clips: readonly ClipBox[], m: TimelineModel) => readonly (OperationCall | null)[];
  /** Repeated runs with the same key join one entry (the history's `merge`). */
  merge?: (clips: readonly ClipBox[]) => string;
  /** Once its calls show in the document, with the clips and the model from before. */
  shown?: (clips: readonly ClipBox[], m: TimelineModel) => void;
  /** A held key repeats it. */
  repeat?: true;
  /** The palette and its key only, in no menu. */
  menu?: false;
}

export function selectedEdit(o: SelectedEdit): Command {
  const when = o.when ?? ((clips) => clips.length > 0);
  return {
    id: o.id,
    get title() {
      return o.titleOf();
    },
    get does() {
      return o.doesOf();
    },
    category: "Edit",
    menuGroup: "clip",
    ...(o.shortcut ? { shortcut: o.shortcut } : {}),
    ...(o.repeat ? { repeat: true as const } : {}),
    ...(o.menu === false ? { menu: false as const } : {}),
    needsProject: true,
    when: () => {
      const m = currentTimelineModel();
      return when(selectedBoxes(m), m);
    },
    run: () => {
      // Discard transient drag values before deriving any operation from the model.
      endGestureFirst();
      const m = currentTimelineModel();
      const clips = selectedBoxes(m);
      if (!when(clips, m)) return Promise.resolve();
      const written = writeCalls(o.calls(clips, m), o.merge?.(clips));
      if (!o.shown) return written;
      // shown at once, except behind an Undo still being saved: then once it is written
      if (currentTimelineModel() === m) return written.then(() => o.shown?.(clips, m));
      o.shown(clips, m);
      return written;
    },
  };
}
