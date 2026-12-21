/**
 * What the Code viewer shows (plan Task 25): the primary selected clip's component, or the file
 * it is pinned to. One controller per page, outside React, so a dock rebuild (every layout change
 * remounts the panel) keeps the pin; the panel only starts it while mounted. The pin is page
 * memory: off at start, gone after a restart, and dropped when the open project changes.
 *
 * - **Following:** the primary clip (`primaryClip`) names its component. The worker identifies
 *   its entry file for Code, Edit and Live Checks. A built-in component, an
 *   audio clip or a component no file defines has no code to show.
 * - **Pinned:** the file stays whatever is selected. Read again after each change to the
 *   components; a pinned file that is gone shows "not found" until it comes back or is unpinned.
 * - Reads that answer out of order never win: only the newest ask is shown. Pinning drops an
 *   answer on its way, so the pin and the file shown always agree.
 * - While an answer is on its way, what is shown stays (another file, an empty state): the panel
 *   never blanks between two clips. Only from nothing shown is there a wait ("loading").
 */

import type { Refusal } from "@kinetic/project";
import type { CodeFile } from "../../../shared/code-files.js";
import { type ProjectSelection, primaryClip } from "../../../shared/selection.js";

/** What the viewer's body shows. */
export type ViewerBody =
  /** No clip is selected and nothing is pinned. */
  | { kind: "nothing" }
  /** The clip has no code file here: a built-in component (`builtIn`), or none defines it. */
  | { kind: "noCode"; builtIn: boolean }
  /** The first answer since nothing was shown hasn't come yet (the body stays empty). */
  | { kind: "loading" }
  | { kind: "code"; file: string; text: string }
  /** The pinned file is gone (deleted or moved). */
  | { kind: "gone"; file: string }
  /** The file is there but can't be shown, and why. */
  | { kind: "unreadable"; file: string; why: UnreadableWhy };

/** Why a file can't be shown, one reason per read refusal the panel can name: over the size
    code files may have, not text, no permission to read it, another program has it locked, a
    disk error (only `code.ioFailed`), a link leading outside components/, a folder named like
    a file, components/ a link to a folder that isn't there, a name ending in .asar on the way
    to it; `unknown` for anything else (no
    project, a bad path, a code this panel doesn't know, the call to main failed), where the
    panel gives no reason rather than guess one. */
export type UnreadableWhy =
  | "tooLarge"
  | "notText"
  | "noAccess"
  | "busy"
  | "disk"
  | "outside"
  | "folder"
  | "noFolder"
  | "asar"
  | "unknown";

/** A read's refusal code to the reason the panel gives. */
const WHY: Record<string, UnreadableWhy> = {
  "code.tooLarge": "tooLarge",
  "code.notText": "notText",
  "code.unreadable": "noAccess",
  "code.busy": "busy",
  "code.ioFailed": "disk",
  "code.outsideComponents": "outside",
  "code.notFile": "folder",
  "code.unavailable": "noFolder",
  "code.asarName": "asar",
};

export interface ViewerState {
  /** The pinned file, or null while it follows the selection. */
  pinned: string | null;
  shows: ViewerBody;
}

/** The clip the viewer follows: the primary selected clip, if it is a component clip. */
export interface FollowedClip {
  clipId: string;
  component: string;
}

export interface ViewerDeps {
  /** The file that defines a component clip's component (`components/...`), else null. */
  locate(clip: FollowedClip): Promise<string | null>;
  read(file: string): Promise<CodeFile | { refusal: Refusal }>;
  /** Whether `component` is one of the engine's own components. */
  isBuiltIn(component: string): boolean;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The primary selected clip of `doc` (project.json) with its component, or null (none
    selected, or an audio clip). */
export function followedClip(s: ProjectSelection, doc: unknown): FollowedClip | null {
  const id = primaryClip(s);
  if (id === undefined || !isObj(doc) || !Array.isArray(doc.tracks)) return null;
  for (const t of doc.tracks) {
    if (!isObj(t) || !Array.isArray(t.clips)) continue;
    for (const c of t.clips) {
      if (isObj(c) && c.id === id)
        return typeof c.component === "string" ? { clipId: id, component: c.component } : null;
    }
  }
  return null;
}

/** What a file's read answers, as a body. */
function bodyOfRead(file: string, r: CodeFile | { refusal: Refusal }): ViewerBody {
  if (!("refusal" in r)) return { kind: "code", file, text: r.text };
  if (r.refusal.code === "code.missing") return { kind: "gone", file };
  return {
    kind: "unreadable",
    file,
    why: Object.hasOwn(WHY, r.refusal.code) ? (WHY[r.refusal.code] as UnreadableWhy) : "unknown",
  };
}

/** The file a body shows (or names), if any: what Pin pins. */
export function fileOf(shows: ViewerBody): string | null {
  return shows.kind === "code" || shows.kind === "gone" || shows.kind === "unreadable"
    ? shows.file
    : null;
}

export interface CodeViewer {
  get(): ViewerState;
  subscribe(fn: () => void): () => void;
  /** The clip followed now (the selection and the document changed). Asks again only when the
      clip or its component changed and nothing is pinned; true when it asked. */
  follow(clip: FollowedClip | null): boolean;
  /** The components changed on disk (or a code change was written): reads the shown file again. */
  refresh(): void;
  /** Pins the shown file (none shown: nothing happens), or unpins. */
  setPinned(on: boolean): void;
  /** A new project (or none): unpinned, nothing shown. */
  reset(): void;
}

export function createCodeViewer(deps: ViewerDeps): CodeViewer {
  let state: ViewerState = { pinned: null, shows: { kind: "nothing" } };
  let clip: FollowedClip | null = null;
  /** The newest ask: an answer to an older one is dropped. */
  let ask = 0;
  const listeners = new Set<() => void>();

  const set = (next: ViewerState) => {
    if (next.pinned === state.pinned && sameBody(next.shows, state.shows)) return;
    state = next;
    for (const l of [...listeners]) l();
  };
  const show = (mine: number, shows: ViewerBody) => {
    if (mine === ask) set({ ...state, shows });
  };

  /** Shows the target now (the pin, else the followed clip). What is shown stays until the
      answer comes (no blank between two files); from nothing, it waits on an empty body. */
  const load = () => {
    const mine = ++ask;
    const pinned = state.pinned;
    if (pinned === null && clip === null) {
      set({ ...state, shows: { kind: "nothing" } });
      return;
    }
    if (state.shows.kind === "nothing") set({ ...state, shows: { kind: "loading" } });
    // the call to main failed: no cause to name
    const failed = (file: string) => () => show(mine, { kind: "unreadable", file, why: "unknown" });
    if (pinned !== null) {
      deps.read(pinned).then((r) => show(mine, bodyOfRead(pinned, r)), failed(pinned));
      return;
    }
    const c = clip as FollowedClip;
    deps.locate(c).then(
      (file) => {
        if (mine !== ask) return;
        if (file === null) {
          show(mine, { kind: "noCode", builtIn: deps.isBuiltIn(c.component) });
          return;
        }
        deps.read(file).then((r) => show(mine, bodyOfRead(file, r)), failed(file));
      },
      () => show(mine, { kind: "noCode", builtIn: deps.isBuiltIn(c.component) }),
    );
  };

  return {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    follow(next) {
      if (next?.clipId === clip?.clipId && next?.component === clip?.component) return false;
      clip = next;
      if (state.pinned !== null) return false;
      load();
      return true;
    },
    refresh() {
      load();
    },
    setPinned(on) {
      if (on) {
        const file = fileOf(state.shows);
        if (state.pinned !== null || file === null) return;
        // an answer on its way (the followed clip's) would show another file under the pin
        ask++;
        set({ ...state, pinned: file });
        return;
      }
      if (state.pinned === null) return;
      set({ ...state, pinned: null });
      // back to following: the pinned file stays on screen until the followed clip's answer
      load();
    },
    reset() {
      ask++;
      clip = null;
      set({ pinned: null, shows: { kind: "nothing" } });
    },
  };
}

function sameBody(a: ViewerBody, b: ViewerBody): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "noCode" && b.kind === "noCode") return a.builtIn === b.builtIn;
  if (a.kind === "code" && b.kind === "code") return a.file === b.file && a.text === b.text;
  if (a.kind === "unreadable" && b.kind === "unreadable")
    return a.file === b.file && a.why === b.why;
  return fileOf(a) === fileOf(b);
}
