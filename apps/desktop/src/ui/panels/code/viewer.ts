/**
 * The page's one Code viewer controller (`follow.ts`), wired to the app: main finds a component's
 * file (`locateClip`) and reads it (`code.read`); the store's selection, document and component
 * builds drive it while a Code panel is mounted (`followWhileMounted`). The pin lives here, not
 * in the panel, so a dock rebuild keeps it; it is page memory, so a restart starts unpinned, and
 * another project (or none) drops it.
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { CODE_FOLDER } from "../../../shared/code-files.js";
import { onCodeApplied } from "../../history.js";
import { type StoreState, useStore } from "../../store.js";
import { type CodeViewer, createCodeViewer, followedClip } from "./follow.js";

export const codeViewer: CodeViewer = createCodeViewer({
  async locate(clip) {
    const at = await window.kinetic.project.locateClip({ ...clip, kind: "component" });
    // not a code file: main points at the clip in project.json when no file defines it
    return at?.file.startsWith(`${CODE_FOLDER}/`) ? at.file : null;
  },
  read: (file) => window.kinetic.code.read(file),
  isBuiltIn: (name) => BUILTIN_COMPONENTS.has(name),
});

/** The project the viewer's pin belongs to (undefined: none seen yet). */
let projectDir: string | null | undefined;
let mounted = 0;
let stop: (() => void) | undefined;

/** What makes the shown file worth reading again: the component build (a component file
    changed on disk) and what main found wrong with it. */
const builtFrom = (s: StoreState) => [s.project?.load.componentCode, s.problems] as const;

function sync(s: StoreState): void {
  const dir = s.project?.dir ?? null;
  if (dir !== projectDir) {
    if (projectDir !== undefined) codeViewer.reset();
    projectDir = dir;
  }
  codeViewer.follow(s.project ? followedClip(s.selection, s.project.load.project) : null);
}

/**
 * Follows the selection while a Code panel is mounted (any number of them; returns the stop).
 * Off screen it does nothing, but the pin stays.
 */
export function followWhileMounted(): () => void {
  if (mounted++ === 0) {
    const s = useStore.getState();
    sync(s);
    codeViewer.refresh();
    const offStore = useStore.subscribe((now, prev) => {
      // the store changes every frame while playing: only these two matter here
      if (now.selection !== prev.selection || now.project !== prev.project) sync(now);
      const [code, problems] = builtFrom(now);
      const [codeBefore, problemsBefore] = builtFrom(prev);
      if (
        now.project?.dir === prev.project?.dir &&
        (code !== codeBefore || problems !== problemsBefore)
      )
        codeViewer.refresh();
    });
    const offCode = onCodeApplied(() => codeViewer.refresh());
    stop = () => {
      offStore();
      offCode();
    };
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--mounted === 0) {
      stop?.();
      stop = undefined;
    }
  };
}
