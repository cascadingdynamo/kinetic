/**
 * The window registry (ADR 0016): every kind of extra window (Settings, a popped-out panel, the
 * clean preview, later the Code Editor) registers once here with its id, title, component, size
 * and where its place is kept; `openWindow` (open.ts) opens windows of a registered kind.
 *
 * Kinetic's own kinds have bare ids (`settings`, `panel`, `clean-preview`, `code-editor`; no other bare id is
 * taken); any other kind is `<owner>.<name>`. A kind's id is part of its windows' keys, so it is
 * lower case and 58 characters at most. Its sizes are ones main accepts (200 to 10000, the
 * minimum within the default).
 */
import type { ComponentType } from "react";
import type { UiText } from "../../shared/strings/index.js";

/** The bare ids Kinetic's own kinds may take; every other kind is `<owner>.<name>`. */
export const BUILT_IN_WINDOW_KINDS: readonly string[] = [
  "settings",
  "panel",
  "clean-preview",
  "code-editor",
];

/** The longest kind id: its windows' keys (`<id>:<n>`) must stay within main's 64 characters. */
export const MAX_KIND_ID = 58;

/** `<owner>.<name>`: a lower-case owner, then one or more dotted lower-case parts. */
const OWNED_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;

type Size = { width: number; height: number };

export interface WindowKind<P = object> {
  /** A built-in kind's bare id, else `<owner>.<name>`. */
  id: string;
  /** The window's name (its title bar, the task bar): `t()` of a key. Read when it opens. */
  title: (props: P) => UiText<"title">;
  /** What the window shows; `windowKey` is the window's own key. */
  component: ComponentType<P & { windowKey: string }>;
  /** One window of this kind at most, keyed by the kind's id: opening it again focuses it. */
  single?: true;
  /** Offers keep on top (off when it opens, never saved). */
  keepOnTop?: true;
  /** `"tool"`: the app's window frame (title area, palette, toasts); `"bare"`: nothing but the
      component (the clean preview). */
  chrome: "tool" | "bare";
  /** Its size when it opens with no place kept, and the smallest it may be (CSS px). */
  size: { default: Size; min: Size };
  /** Where its place is kept: main's state.json, the page's layout, or nowhere. */
  remember: "state" | "page" | "none";
  /** The user's own close (its X, Alt+F4, a command): what it means for this kind. Without it the
      window closes. Never called for the ending, a page reload, a crash or a removed kind.
      Main hears the request once this settles; until then (and with no question open) an X 2 s
      or more after the first closes the window without asking again, so it must close the
      window, open a question, or settle soon. An X while it is still answering is not passed. */
  onCloseRequest?: (key: string) => void | Promise<void>;
}

// biome-ignore lint/suspicious/noExplicitAny: the registry holds kinds of any props type
type AnyKind = WindowKind<any>;

const kinds = new Map<string, AnyKind>();
const removedListeners = new Set<(id: string) => void>();

const sizeOk = (s: Size) =>
  [s.width, s.height].every((n) => Number.isInteger(n) && n >= 200 && n <= 10000);

/**
 * Registers a kind of window; returns its removal, which also closes its open windows (without
 * its `onCloseRequest`). Throws for an id already registered, an id that is neither a built-in
 * kind's nor `<owner>.<name>`, or a size main would refuse.
 */
export function registerWindowKind<P>(k: WindowKind<P>): () => void {
  if (!BUILT_IN_WINDOW_KINDS.includes(k.id) && !OWNED_ID.test(k.id))
    throw new Error(
      `window kind "${k.id}": an id is "<owner>.<name>" in lower case (bare ids are Kinetic's own kinds)`,
    );
  if (k.id.length > MAX_KIND_ID)
    throw new Error(
      `window kind "${k.id}": an id is ${MAX_KIND_ID} characters at most (its windows' keys are "<id>:<n>", 64 at most)`,
    );
  if (kinds.has(k.id)) throw new Error(`Window kind "${k.id}" is already registered`);
  const { default: d, min } = k.size;
  if (!sizeOk(d) || !sizeOk(min) || min.width > d.width || min.height > d.height)
    throw new Error(
      `window kind "${k.id}": its size must be whole, 200 to 10000, the minimum within the default`,
    );
  const entry = k as AnyKind;
  kinds.set(k.id, entry);
  return () => {
    if (kinds.get(k.id) !== entry) return;
    kinds.delete(k.id);
    for (const l of [...removedListeners]) l(k.id);
  };
}

/** The registered kind with this id, if any. */
export function getWindowKind(id: string): AnyKind | undefined {
  return kinds.get(id);
}

/** Calls `fn` with the id of each kind removed (the window layer closes its windows). */
export function onWindowKindRemoved(fn: (id: string) => void): () => void {
  removedListeners.add(fn);
  return () => {
    removedListeners.delete(fn);
  };
}
