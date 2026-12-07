/**
 * What the Code viewer shows (plan Task 25): the primary selected clip's component, or the file
 * it is pinned to. One controller per page, outside React, so a dock rebuild (every layout change
 * remounts the panel) keeps the pin; the panel only starts it while mounted. The pin is page
 * memory: off at start, gone after a restart, and dropped when the open project changes.
 *
 * - **Following:** the primary clip (`primaryClip`) names its component; main finds the file that
 *   defines it (`locateClip`, the same search Live Checks' rows use). A built-in component, an
 *   audio clip or a component no file defines has no code to show.
 * - **Pinned:** the file stays whatever is selected. Read again after each change to the
 *   components; a pinned file that is gone shows "not found" until it comes back or is unpinned.
 * - Reads that answer out of order never win: only the newest ask is shown.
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
  /** The first answer for a new target hasn't come yet (the body stays empty). */
  | { kind: "loading" }
  | { kind: "code"; file: string; text: string }
  /** The pinned file is gone (deleted or moved). */
  | { kind: "gone"; file: string }
  /** The file is there but can't be shown (too big, not text, no permission). */
  | { kind: "unreadable"; file: string };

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
  return r.refusal.code === "code.missing" ? { kind: "gone", file } : { kind: "unreadable", file };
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
      clip or its component changed. */
  follow(clip: FollowedClip | null): void;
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

  /** Shows the target now (the pin, else the followed clip); `keep`: the body stays until the
      answer comes (a re-read of the same target), else it empties first. */
  const load = (keep: boolean) => {
    const mine = ++ask;
    const pinned = state.pinned;
    if (pinned === null && clip === null) {
      set({ ...state, shows: { kind: "nothing" } });
      return;
    }
    if (!keep) set({ ...state, shows: { kind: "loading" } });
    const failed = (file: string) => () => show(mine, { kind: "unreadable", file });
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
      if (next?.clipId === clip?.clipId && next?.component === clip?.component) return;
      clip = next;
      if (state.pinned === null) load(false);
    },
    refresh() {
      load(true);
    },
    setPinned(on) {
      if (on) {
        const file = fileOf(state.shows);
        if (state.pinned !== null || file === null) return;
        set({ ...state, pinned: file });
        return;
      }
      if (state.pinned === null) return;
      const was = state.pinned;
      set({ ...state, pinned: null });
      // back to following: the same file stays on screen while it is the one followed
      load(fileOf(state.shows) === was);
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
  return fileOf(a) === fileOf(b);
}
