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

/** Brings the starter font `font` into the project and makes the calls `callsFor` gives for its
    asset, asked once it is there. The History names the change by those calls, as for a font the
    project has. */
export async function chooseStarterFont(
  font: string,
  callsFor: (asset: string) => OperationCall[],
): Promise<void> {
  const path = await copyStarterFont(font);
  if (path === undefined) return;
  const { id, calls } = fontAsset(useStore.getState().project?.load.project, path);
  const values = callsFor(id);
  if (values.length === 0) return; // what it was for is gone
  const labelText = entryName({ by: "you", calls: values }, historyNames());
  await applyBatch([...calls, ...values], { by: "you", labelText });
}
