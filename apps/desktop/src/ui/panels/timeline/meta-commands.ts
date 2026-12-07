/**
 * The clip meta commands (plan Task 37; #56, #57, #11), the Timeline's way to the clip states the
 * Inspector's Clip section also edits: turn the selected clips off or on (Shift+E), group them
 * (Ctrl+G: they select and move together; linking a sound to a picture clip is a group of two,
 * owner answer 6), ungroup them (Ctrl+Shift+G), and a colour label each, or none (palette only:
 * ten commands would crowd the Edit menu). Each acts on the selection with or without the panel
 * (a closed panel stays closed) and writes one batch, one history entry, holding a call only for
 * a clip it changes.
 */
import { CLIP_LABELS, type OperationCall } from "@kinetic/project";
import { t } from "../../../shared/strings/index.js";
import type { Command } from "../../commands/registry.js";
import { labelCalls, toggleEnabledCalls } from "../../editing/clip-meta.js";
import { labelName } from "../../editing/label-names.js";
import { applyBatch } from "../../history.js";
import type { Text } from "../../look/kit/text.js";
import { useStore } from "../../store.js";
import { type ClipBox, groupOf, type TimelineModel } from "./model/model.js";
import { currentTimelineModel } from "./use-model.js";

/** The selected clips the model shows, in selection order. */
function selectedBoxes(m: TimelineModel): ClipBox[] {
  return useStore.getState().selection.clips.flatMap((id) => {
    const c = m.clips.get(id);
    return c ? [c] : [];
  });
}

/** Writes `calls` as one entry; nothing when there are none. */
function write(calls: readonly OperationCall[]): Promise<void> {
  if (calls.length === 0) return Promise.resolve();
  return applyBatch([...calls], { by: "you" }).then(() => {});
}

/** `group-N`, the first N no clip of the model uses as its group. */
export function freshGroupId(m: TimelineModel): string {
  const used = new Set<string>();
  for (const c of m.clips.values()) if (c.group !== undefined) used.add(c.group);
  let n = 1;
  while (used.has(`group-${n}`)) n++;
  return `group-${n}`;
}

/** Every clip of the groups the given clips are in, each once. */
function groupedWith(m: TimelineModel, clips: readonly ClipBox[]): string[] {
  const out = new Set<string>();
  for (const c of clips) if (c.group !== undefined) for (const id of groupOf(m, c.id)) out.add(id);
  return [...out];
}

function clipCommand(
  o: Pick<Command, "id" | "shortcut" | "menu"> & {
    titleOf: () => string;
    doesOf: () => Text<"description">;
    when: (clips: ClipBox[], m: TimelineModel) => boolean;
    calls: (clips: ClipBox[], m: TimelineModel) => OperationCall[];
  },
): Command {
  const m = () => currentTimelineModel();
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
    ...(o.menu === false ? { menu: false as const } : {}),
    needsProject: true,
    when: () => {
      const model = m();
      return o.when(selectedBoxes(model), model);
    },
    run: () => {
      const model = m();
      return write(o.calls(selectedBoxes(model), model));
    },
  };
}

const any = (clips: ClipBox[]) => clips.length > 0;

export function clipMetaCommands(): Command[] {
  return [
    clipCommand({
      id: "clip.toggleEnabled",
      shortcut: "Shift+E",
      titleOf: () => t("command.clip.toggleEnabled"),
      doesOf: () => t("command.clip.toggleEnabled.does"),
      when: any,
      calls: toggleEnabledCalls,
    }),
    clipCommand({
      id: "clip.group",
      shortcut: "Ctrl+G",
      titleOf: () => t("command.clip.group"),
      doesOf: () => t("command.clip.group.does"),
      when: (clips) => clips.length > 1,
      calls: (clips, m) => [
        {
          type: "setClipGroup",
          payload: { clips: clips.map((c) => c.id), group: freshGroupId(m) },
        },
      ],
    }),
    clipCommand({
      id: "clip.ungroup",
      shortcut: "Ctrl+Shift+G",
      titleOf: () => t("command.clip.ungroup"),
      doesOf: () => t("command.clip.ungroup.does"),
      when: (clips) => clips.some((c) => c.group !== undefined),
      calls: (clips, m) => {
        const ids = groupedWith(m, clips);
        return ids.length === 0
          ? []
          : [{ type: "setClipGroup", payload: { clips: ids, group: null } }];
      },
    }),
    ...CLIP_LABELS.map((label) =>
      clipCommand({
        id: `clip.color.${label}`,
        menu: false,
        titleOf: () => t("command.clip.color", { name: labelName(label) }),
        doesOf: () => t("command.clip.color.does", { name: labelName(label) }),
        when: any,
        calls: (clips) => labelCalls(clips, label),
      }),
    ),
    clipCommand({
      id: "clip.colorNone",
      menu: false,
      titleOf: () => t("command.clip.colorNone"),
      doesOf: () => t("command.clip.colorNone.does"),
      when: any,
      calls: (clips) => labelCalls(clips, null),
    }),
  ];
}
