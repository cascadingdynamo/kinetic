/**
 * The code editor's keys and the app's shortcuts (plan Task 25A): the conflict table. Inside a
 * focused edit view the editor's keys come first; a Ctrl shortcut it doesn't bind goes on to the
 * app's command (the content lends them: `LENDS_SHORTCUTS`). This test lists every app shortcut
 * the editor binds too, so a new app shortcut that the editor would hide, or a CodeMirror update
 * that starts binding one (Ctrl+K, Ctrl+,), fails here until the table says who wins and why.
 */
import { history } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES, type FactProfile } from "../../src/shared/machine-facts.js";
import { EDIT_KEYS, READ_KEYS } from "../../src/ui/code/view/keys.js";
import { canonicalShortcut } from "../../src/ui/commands/keys.js";
import { KEPT_BY_FIELD } from "../../src/ui/commands/lends-shortcuts.js";
import { registerBuiltIns } from "../helpers/built-in-commands.js";

/** A CodeMirror key ("Mod-Shift-z", "Ctrl-Alt-ArrowUp") on Windows and Linux, as the app spells
    shortcuts ("Ctrl+Shift+Z"). */
function appSpelling(key: string): string {
  const parts = key.split(/-(?!$)/);
  const name = parts.pop() as string;
  const mods = parts.map((m) => (m === "Mod" || m === "Cmd" || m === "Meta" ? "Ctrl" : m));
  return canonicalShortcut([...mods, name].join("+"));
}

/** Every key a keymap binds on Windows and Linux (its `win`/`linux` form, else `key`), and
    each one's Shift form where it has a `shift` command (select by word: Ctrl+Shift+Left). */
const bound = (keys: readonly { key?: string; win?: string; linux?: string; shift?: unknown }[]) =>
  new Set(
    keys.flatMap((k) =>
      [k.win ?? k.key, k.linux ?? k.key]
        .filter((name): name is string => !!name)
        .flatMap((name) => (k.shift ? [name, `Shift-${name}`] : [name]))
        .map(appSpelling),
    ),
  );

/** The keys a focused edit view keeps from the app: what its keymap binds, and what the field
    keeps natively (the clipboard keys, `KEPT_BY_FIELD`, which the app's key handler reads too). */
const editorKeys = () => new Set([...bound(EDIT_KEYS), ...KEPT_BY_FIELD.map(canonicalShortcut)]);

/**
 * The app shortcuts the editor binds too, and who wins inside a focused edit view. Outside the
 * editor every one of them is the app's.
 */
const CONFLICTS: Record<string, string> = {
  "Ctrl+Z": "editor: its own fine-grained undo while focused (spec §10); the app's Undo elsewhere",
  "Ctrl+Shift+Z": "editor: its own redo while focused (spec §10)",
  "Ctrl+Y": "editor: its own redo while focused (spec §10)",
  "Ctrl+ArrowLeft":
    "editor: moves the cursor a word, as every text editor does; Pan Left is the Preview's",
  "Ctrl+ArrowRight":
    "editor: moves the cursor a word, as every text editor does; Pan Right is the Preview's",
  "Ctrl+I": "editor: selects the code around the cursor; Import Files… is in the menus too",
  "Ctrl+Shift+ArrowLeft":
    "editor: selects a word to the left, as every text editor does; Pan Left by a page is the Preview's",
  "Ctrl+Shift+ArrowRight":
    "editor: selects a word to the right, as every text editor does; Pan Right by a page is the Preview's",
  // owner, 2026-12-06: in a focused code view these scroll the code, as most editors do
  "Ctrl+ArrowUp": "editor: scrolls the code up a line (owner); Pan Up is the Preview's",
  "Ctrl+ArrowDown": "editor: scrolls the code down a line (owner); Pan Down is the Preview's",
  "Ctrl+Shift+ArrowUp":
    "editor: scrolls the code up a page (owner); Pan Up by a page is the Preview's",
  "Ctrl+Shift+ArrowDown":
    "editor: scrolls the code down a page (owner); Pan Down by a page is the Preview's",
};

/** Navigation shortcuts lent on purpose: the editor has no use for them. */
const LENT: Record<string, string> = {
  "Ctrl+Shift+PageUp": "app: moves the tab left, as browsers do; the editor doesn't use it",
  "Ctrl+Shift+PageDown": "app: moves the tab right, as browsers do; the editor doesn't use it",
};
const NAV = /^(Arrow|Home$|End$|Page)/;

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  vi.unstubAllGlobals();
});

describe("the code editor's keys and the app's shortcuts", () => {
  const appShortcuts = async (profile: FactProfile) =>
    (await registerBuiltIns(profile, offs)).flatMap((c) =>
      [c.shortcut, ...(c.altShortcuts ?? [])]
        .filter((s): s is string => !!s)
        .map(canonicalShortcut),
    );

  it.each(Object.keys(FACT_PROFILES) as FactProfile[])(
    "every app shortcut the editor also keeps is in the conflict table, and only those (%s)",
    async (profile) => {
      const editor = editorKeys();
      // keys the app reaches from inside the editor at all: Ctrl ones (lent); plain keys are typing
      const reachable = (await appShortcuts(profile)).filter((s) => s.startsWith("Ctrl+"));
      const both = [...new Set(reachable.filter((s) => editor.has(s)))].sort();
      expect(both).toEqual(Object.keys(CONFLICTS).sort());
      // the navigation keys it lends are only the ones lent on purpose
      const lentNav = [
        ...new Set(
          reachable.filter((s) => !editor.has(s) && NAV.test(s.split("+").at(-1) as string)),
        ),
      ].sort();
      expect(lentNav).toEqual(Object.keys(LENT).sort());
    },
  );

  it("the field keeps the clipboard and editing keys it handles natively", () => {
    const kept = new Set(KEPT_BY_FIELD.map(canonicalShortcut));
    for (const k of ["Ctrl+C", "Ctrl+X", "Ctrl+V", "Ctrl+Shift+V", "Ctrl+Insert", "Ctrl+A"])
      expect(kept.has(canonicalShortcut(k)), k).toBe(true);
    for (const k of ["Ctrl+Z", "Ctrl+Shift+Z", "Ctrl+Y", "Ctrl+Backspace", "Ctrl+Delete"])
      expect(kept.has(canonicalShortcut(k)), k).toBe(true);
  });

  it("the palette and Settings keys are not the editor's, so they reach the app", () => {
    const editor = editorKeys();
    expect(editor.has("Ctrl+K")).toBe(false);
    expect(editor.has("Ctrl+,")).toBe(false);
  });

  it("the editor takes Undo and Redo even with nothing to undo (never the app's from inside)", () => {
    for (const key of ["Mod-z", "Mod-y", "Mod-Shift-z"]) {
      const b = EDIT_KEYS.find((k) => k.key === key);
      expect(b?.preventDefault).toBe(true);
      // run with nothing to undo: still handled
      const target = { state: EditorState.create({ extensions: [history()] }), dispatch: () => {} };
      expect(b?.run?.(target as never)).toBe(true);
    }
  });

  it("a read view takes select-all and the keys that scroll it; Space and the app's keys stay the app's", () => {
    expect([...bound(READ_KEYS)].sort()).toEqual(
      [
        "Ctrl+A",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        "Ctrl+Home",
        "Ctrl+End",
        "Ctrl+ArrowUp",
        "Ctrl+ArrowDown",
        "Ctrl+Shift+ArrowUp",
        "Ctrl+Shift+ArrowDown",
      ]
        .map(canonicalShortcut)
        .sort(),
    );
  });

  it("a read view's Home, End, arrows and paging keys scroll the code (not the Preview's frames: 25A review I4)", () => {
    const scroller = {
      scrollTop: 500,
      scrollLeft: 100,
      clientHeight: 200,
      clientWidth: 300,
      scrollHeight: 2000,
      scrollWidth: 900,
    };
    const view = { scrollDOM: scroller, defaultLineHeight: 20, defaultCharacterWidth: 8 };
    const run = (key: string) => {
      const b = READ_KEYS.find((k) => k.key === key);
      expect(b?.run?.(view as never), key).toBe(true);
    };
    run("Home");
    expect(scroller.scrollTop).toBe(0);
    run("End");
    expect(scroller.scrollTop).toBe(2000 - 200);
    run("PageUp");
    expect(scroller.scrollTop).toBeLessThan(1800);
    run("ArrowUp");
    run("ArrowDown");
    const left = scroller.scrollLeft;
    run("ArrowRight");
    expect(scroller.scrollLeft).toBeGreaterThan(left);
    run("ArrowLeft");
    expect(scroller.scrollLeft).toBe(left);
  });

  it("Ctrl+Up and Ctrl+Down scroll the code a line, with Shift a page, in either view (owner, 2026-12-06)", () => {
    for (const keys of [READ_KEYS, EDIT_KEYS]) {
      const scroller = {
        scrollTop: 500,
        scrollLeft: 0,
        clientHeight: 200,
        clientWidth: 300,
        scrollHeight: 2000,
        scrollWidth: 300,
      };
      const view = { scrollDOM: scroller, defaultLineHeight: 20, defaultCharacterWidth: 8 };
      const run = (key: string) => {
        const b = keys.find((k) => k.key === key);
        expect(b?.run?.(view as never), key).toBe(true);
        expect(b?.preventDefault ?? true, key).toBe(true);
      };
      // Ctrl on every system: "Mod-" would be Cmd on macOS, taking its start and end of document
      run("Ctrl-ArrowDown");
      expect(scroller.scrollTop).toBe(520);
      run("Ctrl-ArrowUp");
      expect(scroller.scrollTop).toBe(500);
      run("Ctrl-Shift-ArrowDown");
      expect(scroller.scrollTop).toBe(680);
      run("Ctrl-Shift-ArrowUp");
      expect(scroller.scrollTop).toBe(500);
      expect(keys.some((k) => /^Mod-(Shift-)?Arrow(Up|Down)$/.test(k.key ?? ""))).toBe(false);
    }
  });
});
