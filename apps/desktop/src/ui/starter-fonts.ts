/**
 * The starter fonts in the page (shared/starter-fonts.ts has the list, main/starter-font.ts copies them): what a font
 * list offers beside the project's own, and choosing one. The file is copied into the project
 * first, then the asset and what uses it are one change: Undo takes both back and leaves the file,
 * which the next choice uses again.
 */
import { createOperationContext, type OperationCall } from "@kinetic/project";
import { useEffect, useState } from "react";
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

/** The values each choice whose font is still being copied is to set. */
const waiting = new Set<Set<string>>();
const keyOf = (id: string, path: readonly string[]) => JSON.stringify([id, path]);

/** The value at `path` of the clips `ids` was just chosen: a font still being copied for it gives
    way. Told at the choice: the document doesn't change when a clip has that value already, and
    shows it late behind an Undo that is still being written. */
export function valueChosen(ids: readonly string[], path: readonly string[]): void {
  for (const earlier of waiting) for (const id of ids) earlier.delete(keyOf(id, path));
}

/** Brings the starter font `font` into the project and sets it for the clips of `to` whose value is
    still what it was: a copy can take long, and a later choice or change wins. The History names
    the change by its calls, as for a font the project has. */
export async function chooseStarterFont(font: string, to: FontFor): Promise<void> {
  const clipsNow = () => selectedClips(useStore.getState().project?.load.project, to.ids);
  const valuesNow = () =>
    new Map(clipsNow().map((c) => [keyOf(c.clip.id, to.path), to.valueOf(c)]));
  const before = valuesNow();
  const mine = new Set(before.keys());
  valueChosen(to.ids, to.path);
  waiting.add(mine);
  const stop = useStore.subscribe((now, was) => {
    if (now.project === was.project) return;
    const values = valuesNow();
    for (const key of mine) if (values.get(key) !== before.get(key)) mine.delete(key);
  });
  const path = await copyStarterFont(font).finally(() => {
    stop();
    waiting.delete(mine);
  });
  if (path === undefined) return;
  const { id, calls } = fontAsset(useStore.getState().project?.load.project, path);
  const clips = clipsNow().filter((c) => mine.has(keyOf(c.clip.id, to.path)));
  const values = to.callsFor(id, clips);
  if (values.length === 0) return; // what it was for is gone, or has another font by now
  const labelText = entryName({ by: "you", calls: values }, historyNames());
  await applyBatch([...calls, ...values], { by: "you", labelText });
}
