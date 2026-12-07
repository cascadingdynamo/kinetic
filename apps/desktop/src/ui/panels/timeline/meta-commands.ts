/**
 * The clip meta commands (plan Task 37; #56, #57, #11), the Timeline's way to the clip states the
 * Inspector's Clip section also edits: turn the selected clips off or on (Shift+E), group them
 * (Ctrl+G: they select and move together; linking a sound to a picture clip is a group of two,
 * owner answer 6), ungroup them (Ctrl+Shift+G), and a colour label each, or none (palette only:
 * ten commands would crowd the Edit menu). Each acts on the selection with or without the panel
 * (a closed panel stays closed) and writes one batch, one history entry, holding a call only for
 * a clip it changes.
 */
import { CLIP_LABELS } from "@kinetic/project";
import { t } from "../../../shared/strings/index.js";
import type { Command } from "../../commands/registry.js";
import { allEnabled, labelCalls, toggleEnabledCalls } from "../../editing/clip-meta.js";
import { labelName } from "../../editing/label-names.js";
import { type ClipBox, groupOf, type TimelineModel } from "./model/model.js";
import { selectedBoxes, selectedEdit } from "./selected-edit.js";
import { currentTimelineModel } from "./use-model.js";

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

/** The selection is exactly one whole group: grouping it again would change nothing you see. */
function isOneGroup(clips: readonly ClipBox[], m: TimelineModel): boolean {
  const g = clips[0]?.group;
  return (
    g !== undefined &&
    clips.every((c) => c.group === g) &&
    groupOf(m, clips[0]?.id ?? "").length === clips.length
  );
}

/** Turn Clips Off/On's next step: off when every selected clip is on. */
const offNext = () => allEnabled(selectedBoxes(currentTimelineModel()));

export function clipMetaCommands(): Command[] {
  return [
    selectedEdit({
      id: "clip.toggleEnabled",
      shortcut: "Shift+E",
      // says what it will do: off when every selected clip is on, else on (a mix goes on, as
      // the Inspector's mixed switch does)
      titleOf: () =>
        offNext() ? t("command.clip.toggleEnabled.off") : t("command.clip.toggleEnabled.on"),
      doesOf: () =>
        offNext()
          ? t("command.clip.toggleEnabled.off.does")
          : t("command.clip.toggleEnabled.on.does"),
      calls: toggleEnabledCalls,
    }),
    selectedEdit({
      id: "clip.group",
      shortcut: "Ctrl+G",
      titleOf: () => t("command.clip.group"),
      doesOf: () => t("command.clip.group.does"),
      when: (clips, m) => clips.length > 1 && !isOneGroup(clips, m),
      calls: (clips, m) => [
        {
          type: "setClipGroup",
          payload: { clips: clips.map((c) => c.id), group: freshGroupId(m) },
        },
      ],
    }),
    selectedEdit({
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
      selectedEdit({
        id: `clip.color.${label}`,
        menu: false,
        titleOf: () => t("command.clip.color", { name: labelName(label) }),
        doesOf: () => t("command.clip.color.does", { name: labelName(label) }),
        calls: (clips) => labelCalls(clips, label),
      }),
    ),
    selectedEdit({
      id: "clip.colorNone",
      menu: false,
      titleOf: () => t("command.clip.colorNone"),
      doesOf: () => t("command.clip.colorNone.does"),
      calls: (clips) => labelCalls(clips, null),
    }),
  ];
}
