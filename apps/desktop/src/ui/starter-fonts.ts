/**
 * The starter fonts in the page (shared/starter-fonts.ts has the list, main/starter-font.ts copies them): what a font
 * list offers beside the project's own, and choosing one. The file is copied into the project
 * first, then the asset and what uses it are one change: Undo takes both back and leaves the file,
 * which the next choice uses again.
 */
import { createOperationContext, type OperationCall } from "@kinetic/project";
import { useEffect, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import type { StarterFontAnswer } from "../shared/bridge.js";
import { t } from "../shared/strings/index.js";
import type { LoadAsset } from "../worker/protocol.js";
import { type SelectedClip, selectedClips } from "./editing/selected-clips.js";
import { applyBatch, historyNames } from "./history.js";
import { entryName } from "./history-names.js";
import { useStore } from "./store.js";
import { carryWindow } from "./window-scope.js";

const NONE: readonly LoadAsset[] = [];
let read = NONE;
let asked: Promise<readonly LoadAsset[]> | undefined;

/** The starter fonts, each `id` its name, for a list that offers them (`wanted`), none for any
    other; none until main has read them, once for the page. */
export function useStarterFonts(wanted: boolean): readonly LoadAsset[] {
  const [fonts, setFonts] = useState(read);
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    asked ??= window.kinetic.project.starterFonts();
    asked.then(
      (all) => {
        read = all;
        if (!gone) setFonts(all);
      },
      () => {
        asked = undefined; // the next list asks again
      },
    );
    return () => {
      gone = true;
    };
  }, [wanted]);
  return wanted ? fonts : NONE;
}

function fontFix(problem: Extract<StarterFontAnswer, { problem: string }>["problem"]) {
  switch (problem) {
    case "diskFull":
      return t("timeline.font.diskFull.fix");
    case "readOnly":
      return t("timeline.font.readOnly.fix");
    case "notFolder":
      return t("timeline.font.notFolder.fix");
    default:
      return t("timeline.font.failed.fix");
  }
}

/** Copies the starter font `font` (none: Add Text's) into the open project. Its path there, or
    undefined when it isn't: a toast said why, or the project was closed meanwhile. */
export async function copyStarterFont(font?: string): Promise<string | undefined> {
  const askedIn = carryWindow();
  const sessionId = useStore.getState().project?.sessionId;
  if (sessionId === undefined) return undefined;
  const r = await window.kinetic.project
    .copyStarterFont(sessionId, font)
    .catch((): StarterFontAnswer => ({ problem: "failed" }));
  if (useStore.getState().project?.sessionId !== sessionId) return undefined;
  if (!("problem" in r)) return r.path;
  if (r.problem !== "closed") {
    const words = { what: t("timeline.font.what"), fix: fontFix(r.problem) };
    askedIn(() => useStore.getState().toast(t("app.error.toast", words), "bad"));
  }
  return undefined;
}

/** The font asset at `path` in `doc`: its id, and the call that adds it when there is none. */
export function fontAsset(doc: unknown, path: string): { id: string; calls: OperationCall[] } {
  const assets = (doc as { assets?: unknown } | null)?.assets;
  const there = (Array.isArray(assets) ? assets : []).find(
    (a) => a?.type === "font" && a.path === path && typeof a.id === "string",
  );
  if (there) return { id: there.id, calls: [] };
  const id = createOperationContext().newId("a");
  return { id, calls: [{ type: "addAsset", payload: { asset: { id, type: "font", path } } }] };
}

/** What a font is chosen for: the value at `path` of the clips `ids`. `valueOf` reads it, `callsFor`
    sets it to a font asset. */
interface FontFor {
  ids: readonly string[];
  path: readonly string[];
  valueOf(clip: SelectedClip): unknown;
  callsFor(asset: string, clips: readonly SelectedClip[]): OperationCall[];
}

/** The starter font each value (by `keyOf`) is to get, while it is copied and set. */
const useComing = create<ReadonlyMap<string, { font: string }>>(() => new Map());
const keyOf = (id: string, path: readonly string[]) => JSON.stringify([id, path]);

/** Takes `keys` out of what is to come, or with `of` those that wait for that choice. */
function giveWay(keys: Iterable<string>, of?: { font: string }): void {
  const left = new Map(useComing.getState());
  for (const key of keys) if (of === undefined || left.get(key) === of) left.delete(key);
  if (left.size < useComing.getState().size) useComing.setState(left, true);
}

/** The starter font that is on its way to the value at `path` of each clip of `ids`. Its field shows
    it as chosen: a native list doesn't tell of choosing what it shows, so with the font before
    shown, nobody could go back to that one. */
export function useComingFonts(
  ids: readonly string[],
  path: readonly string[],
): (string | undefined)[] {
  const coming = useSyncExternalStore(useComing.subscribe, useComing.getState, useComing.getState);
  return ids.map((id) => coming.get(keyOf(id, path))?.font);
}

/** The value at `path` of the clips `ids` was just chosen: a font still being copied for it gives
    way. Told at the choice: the document doesn't change when a clip has that value already, and
    shows it late behind an Undo that is still being written. */
export function valueChosen(ids: readonly string[], path: readonly string[]): void {
  giveWay(ids.map((id) => keyOf(id, path)));
}

/** Brings the starter font `font` into the project and sets it for the clips of `to` whose value is
    still what it was: a copy can take long, and a later choice or change wins. The History names
    the change by its calls, as for a font the project has. */
export async function chooseStarterFont(font: string, to: FontFor): Promise<void> {
  const clipsNow = () => selectedClips(useStore.getState().project?.load.project, to.ids);
  const valuesNow = () =>
    new Map(clipsNow().map((c) => [keyOf(c.clip.id, to.path), to.valueOf(c)]));
  const before = valuesNow();
  const choice = { font };
  const coming = new Map(useComing.getState());
  for (const key of before.keys()) coming.set(key, choice); // an earlier choice gives way
  useComing.setState(coming, true);
  const stop = useStore.subscribe((now, was) => {
    if (now.project === was.project) return;
    const values = valuesNow();
    const other = now.project?.sessionId !== was.project?.sessionId;
    const changed = [...before.keys()].filter((k) => other || values.get(k) !== before.get(k));
    giveWay(changed, choice);
  });
  try {
    const path = await copyStarterFont(font);
    if (path === undefined) return;
    const { id, calls } = fontAsset(useStore.getState().project?.load.project, path);
    const waits = (c: SelectedClip) =>
      useComing.getState().get(keyOf(c.clip.id, to.path)) === choice;
    const values = to.callsFor(id, clipsNow().filter(waits));
    if (values.length === 0) return; // what it was for is gone, or has another font by now
    const labelText = entryName({ by: "you", calls: values }, historyNames());
    await applyBatch([...calls, ...values], { by: "you", labelText });
  } finally {
    stop();
    giveWay(before.keys(), choice);
  }
}
