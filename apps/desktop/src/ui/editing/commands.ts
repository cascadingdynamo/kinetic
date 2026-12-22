/**
 * Next and previous keyframe (#52, M3 Task 33): the playhead jumps to the next or previous key of
 * the focused value (the selection's `focusedValue`: an Inspector row being edited) over every
 * selected clip, the keyframe control's arrows by keyboard; with no focused value, to any keyed
 * value of the selected clips. A key outside the video's frames is skipped. Playback pauses
 * first, as a frame step does. Neither needs a panel on screen (a closed panel stays closed).
 *
 * Stop Animating makes the focused value static on every selected clip, holding what it shows at
 * the playhead (the Inspector's key diamond menu runs it); it shows only while that value is
 * animated on one of them.
 *
 * Shift+J and Shift+K come from what ADR 0005's commands leave free: J and K are the shuttle (the
 * keys After Effects jumps between keys with, here with Shift), ←/→ stay frame step, Alt+arrows
 * are the Timeline's nudge, [ and ] its trims.
 */
import { t } from "../../shared/strings/index.js";
import { type Command, registerCommand } from "../commands/registry.js";
import { applyBatch } from "../history.js";
import { pageComponents } from "../page-components.js";
import { useStore } from "../store.js";
import { stopAnimatingCalls } from "./edit-value.js";
import { keySchema } from "./key-schema.js";
import { isAnimated, keyNeighbours, keysOf, valueIn } from "./keyframes.js";
import { selectedClips } from "./selected-clips.js";

type Rec = Readonly<Record<string, unknown>>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every value of a clip the value operations name: its props, transform and modifiers' props. */
function everyValue(clip: Rec): unknown[] {
  const own = (v: unknown) => (isRecord(v) ? Object.values(v) : []);
  const mods = Array.isArray(clip.modifiers) ? clip.modifiers : [];
  return [
    ...own(clip.props),
    ...own(clip.transform),
    ...mods.flatMap((m) => (isRecord(m) ? own(m.props) : [])),
  ];
}

/** The key frames the commands jump between, in the video's frames. */
function neighbours() {
  const s = useStore.getState();
  const clips = selectedClips(s.project?.load.project, s.selection.clips).map((c) => c.clip);
  const focused = s.selection.focusedValue;
  const schema = keySchema(pageComponents());
  const keys = clips.flatMap((clip) => {
    if (!focused)
      return everyValue(clip)
        .filter((raw) => isAnimated(raw))
        .flatMap(keysOf);
    const raw = valueIn(clip, focused.path);
    return isAnimated(raw, schema(clip, focused.path)) ? keysOf(raw) : [];
  });
  return keyNeighbours(keys, s.playback.frame, s.project?.length ?? 0);
}

/** Moves the playhead to a key's frame; playback pauses first, as a frame step does. The
    keyframe control's arrows jump through here too. */
export function goToKey(frame: number): void {
  const s = useStore.getState();
  if (s.playback.playing) s.pause();
  useStore.getState().setFrame(frame);
}

/** Stop Animating's batch: the focused value of every selected clip that animates it. */
function stopCalls() {
  const s = useStore.getState();
  const focused = s.selection.focusedValue;
  if (!focused) return [];
  const clips = selectedClips(s.project?.load.project, s.selection.clips).map((c) => c.clip);
  return stopAnimatingCalls(clips, focused.path, s.playback.frame);
}

/** Moves the playhead to the nearest key before (-1) or after (1) it; none: nothing. */
function jump(dir: -1 | 1): void {
  const target = neighbours()[dir > 0 ? "next" : "prev"];
  if (target !== undefined) goToKey(target);
}

export function registerKeyframeCommands(): () => void {
  const defs: Command[] = [
    {
      id: "keyframe.previous",
      get title() {
        return t("command.keyframe.previous");
      },
      get does() {
        return t("command.keyframe.previous.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Shift+J",
      repeat: true,
      needsProject: true,
      run: () => jump(-1),
    },
    {
      id: "keyframe.next",
      get title() {
        return t("command.keyframe.next");
      },
      get does() {
        return t("command.keyframe.next.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Shift+K",
      repeat: true,
      needsProject: true,
      run: () => jump(1),
    },
    {
      id: "keyframe.stopAnimating",
      get title() {
        return t("command.keyframe.stopAnimating");
      },
      get does() {
        return t("command.keyframe.stopAnimating.does");
      },
      category: "Edit",
      needsProject: true,
      when: () => stopCalls().length > 0,
      run: () => {
        void applyBatch(stopCalls(), { by: "you" });
      },
    },
  ];
  const offs = defs.map((d) => registerCommand(d));
  return () => {
    for (const off of offs) off();
  };
}
