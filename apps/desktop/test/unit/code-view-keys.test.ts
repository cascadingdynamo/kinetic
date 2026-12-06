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
import { EDIT_KEYS, READ_KEYS } from "../../src/ui/code/view/keys.js";
import { canonicalShortcut } from "../../src/ui/commands/keys.js";
import { registerBuiltIns } from "../helpers/built-in-commands.js";

/** A CodeMirror key ("Mod-Shift-z", "Ctrl-Alt-ArrowUp") on Windows and Linux, as the app spells
    shortcuts ("Ctrl+Shift+Z"). */
function appSpelling(key: string): string {
  const parts = key.split(/-(?!$)/);
  const name = parts.pop() as string;
  const mods = parts.map((m) => (m === "Mod" || m === "Cmd" || m === "Meta" ? "Ctrl" : m));
  return canonicalShortcut([...mods, name].join("+"));
}

/** Every key a keymap binds on Windows and Linux (its `win`/`linux` form, else `key`). */
const bound = (keys: readonly { key?: string; win?: string; linux?: string }[]) =>
  new Set(
    keys
      .flatMap((k) => [k.win ?? k.key, k.linux ?? k.key])
      .filter((k) => k)
      .map((k) => appSpelling(k as string)),
  );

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
};

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  vi.unstubAllGlobals();
});

describe("the code editor's keys and the app's shortcuts", () => {
  it("every app shortcut the editor also binds is in the conflict table, and only those", async () => {
    const editor = bound(EDIT_KEYS);
    const app = (await registerBuiltIns("arch-based", offs)).flatMap((c) =>
      [c.shortcut, ...(c.altShortcuts ?? [])]
        .filter((s): s is string => !!s)
        .map(canonicalShortcut),
    );
    // keys the app reaches from inside the editor at all: Ctrl ones (lent); plain keys are typing
    const reachable = app.filter((s) => s.startsWith("Ctrl+"));
    const both = [...new Set(reachable.filter((s) => editor.has(s)))].sort();
    expect(both).toEqual(Object.keys(CONFLICTS).sort());
  });

  it("the palette and Settings keys are not the editor's, so they reach the app", () => {
    const editor = bound(EDIT_KEYS);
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

  it("a read view takes only select-all: its arrows scroll, Space and the app's keys stay the app's", () => {
    expect([...bound(READ_KEYS)]).toEqual(["Ctrl+A"]);
  });
});
