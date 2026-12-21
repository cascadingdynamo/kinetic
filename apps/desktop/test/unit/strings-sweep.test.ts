/**
 * The behaviour the strings sweep (plan Task 20) changed: the exemplars' words where they show,
 * the checked Loop Playback and Focus Mode items, key names in the window's language, the editor's
 * failures said from main's codes (E18), and lists of panels joined as the language joins them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodedError } from "../../src/shared/coded-error.js";
import { listText, setLocale, t, userText } from "../../src/shared/strings/index.js";
import { editorFailureText } from "../../src/ui/checks/builtin-sources.js";
import { formatShortcut } from "../../src/ui/commands/keys.js";
import { getCommands } from "../../src/ui/commands/registry.js";
import { layout } from "../../src/ui/layout/api.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { ariaKey } from "../../src/ui/look/kit/key-names.js";
import { ariaKeyShortcuts } from "../../src/ui/look/kit/Tooltip.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { percentUnit } from "../../src/ui/settings/text.js";
import { useStore } from "../../src/ui/store.js";
import { acrossIpc } from "../helpers/across-ipc.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  setLocale("en", null);
  vi.restoreAllMocks();
});
const title = (id: string) => getCommands().find((c) => c.id === id)?.title;
const command = (id: string) => getCommands().find((c) => c.id === id);

describe("exemplars where they show", () => {
  it("E03 and E04: the J and Enter commands", () => {
    offs.push(registerPlaybackCommands());
    expect(title("playback.shuttleBack")).toBe("Play Reverse");
    expect(title("playback.stopAndReturn")).toBe("Stop and Return");
  });

  it("E13: Live Checks with nothing wrong says what it checks", () => {
    expect([t("checks.empty.title"), t("checks.empty.hint")]).toEqual([
      "All checks pass",
      "Checks project.json and every component.",
    ]);
  });

  it("E10, E11, E12: the playhead's value, the empty Preview and the empty Output", () => {
    expect(t("preview.playhead.value", { frame: 1240, time: "0:41.10" })).toBe(
      "Frame 1,240, 0:41.10",
    );
    expect([t("preview.empty.title"), t("preview.empty.hint")]).toEqual([
      "No project open",
      "Open a project folder, or drop one here.",
    ]);
    expect(t("output.empty")).toBe("No output yet");
  });
});

describe("on/off commands have a check", () => {
  it("Loop Playback is checked while looping", () => {
    offs.push(registerPlaybackCommands());
    useStore.getState().setLoop(false);
    expect(command("playback.loop")?.checked?.()).toBe(false);
    useStore.getState().setLoop(true);
    expect(command("playback.loop")?.checked?.()).toBe(true);
    useStore.getState().setLoop(false);
  });

  it("Focus Mode (Ctrl+B) is checked while the Focus layout is on from it", () => {
    offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
    expect(title("layout.toggleFocus")).toBe("Focus Mode");
    const on = vi.spyOn(layout, "inFocusMode").mockReturnValue(false);
    expect(command("layout.toggleFocus")?.checked?.()).toBe(false);
    on.mockReturnValue(true);
    expect(command("layout.toggleFocus")?.checked?.()).toBe(true);
  });

  it("presets are named “<preset> Layout”; a user's own one is quoted", () => {
    offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
    expect(title("layout.preset.Edit")).toBe("Edit Layout");
    expect(title("layout.preset.Compact")).toBe("Compact Layout");
    expect(t("command.layout.userPreset", { name: "Review" })).toBe("“Review” Layout");
  });
});

describe("key names", () => {
  it("are the key caps' words in the window's language; aria-keyshortcuts stays the DOM's names", () => {
    expect(formatShortcut("Ctrl+Shift+PageUp")).toBe("Ctrl+Shift+Page Up");
    expect(formatShortcut("Escape")).toBe("Esc");
    setLocale("de", {
      "key.ctrl": "Strg",
      "key.shift": "Umschalt",
      "key.pageUp": "Bild auf",
    });
    expect(formatShortcut("Ctrl+Shift+PageUp")).toBe("Strg+Umschalt+Bild auf");
    expect(formatShortcut("Shift+ArrowLeft")).toBe("Umschalt+←");
    expect(ariaKeyShortcuts("Strg+Umschalt+Bild auf")).toBe("Control+Shift+PageUp");
    expect(ariaKeyShortcuts("Umschalt+←")).toBe("Shift+ArrowLeft");
    expect(ariaKey("K")).toBe("K");
  });

  it("on macOS are the modifier glyphs (Cmd for Ctrl, as the keys match), in any language", () => {
    vi.stubGlobal("window", { kinetic: { app: { facts: { os: "mac" } } } });
    try {
      expect(formatShortcut("Ctrl+Shift+Z")).toBe("⌘+⇧+Z");
      expect(formatShortcut("Alt+ArrowLeft")).toBe("⌥+←");
      expect(ariaKeyShortcuts("⌘+⇧+Z")).toBe("Meta+Shift+Z");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the editor's failures (E18)", () => {
  const over = (e: Error) => acrossIpc(e, "project:openInEditor");

  it("are said from main's code, in the window's language, after IPC", () => {
    const failed = over(
      new CodedError("notStarted", { command: "kate" }, "Couldn't start /usr/bin/kate."),
    );
    expect(editorFailureText(failed)).toBe(
      "Couldn't start the editor (kate). Check Editor Command in Settings.",
    );
    expect(
      editorFailureText(
        over(new CodedError("notFound", { command: "kate" }, "Couldn't find kate.")),
      ),
    ).toBe("Couldn't find the editor (kate). Check Editor Command in Settings.");
    expect(
      editorFailureText(over(new CodedError("missing", { file: "components/A.tsx" }, "gone"))),
    ).toBe("Couldn't open components/A.tsx. Check that the file exists.");
    const asar = { file: "x.asar/A.tsx", item: "x.asar" };
    expect(editorFailureText(over(new CodedError("asar", asar, "no")))).toBe(
      "Couldn't open x.asar/A.tsx. Rename x.asar without “.asar”.",
    );
    expect(editorFailureText(over(new CodedError("noEditor", {}, "none")))).toBe(
      "No code editor found. Set Editor Command in Settings.",
    );
  });

  it("a failure without a code is not the user's: no words for it here", () => {
    expect(editorFailureText(new Error("boom"))).toBeNull();
  });
});

describe("lists of panels", () => {
  it("join as English writes a list, without the serial comma", () => {
    expect(listText(["Preview"])).toBe("Preview");
    expect(listText(["Preview", "Output"])).toBe("Preview and Output");
    expect(listText(["Preview", "Output", "Timeline"])).toBe("Preview, Output and Timeline");
  });
});

describe("one placeholder name per thing", () => {
  it("a panel is {panel} in the tab's close name, as in the other layout words", () => {
    expect(t("layout.tab.close", { panel: userText("Preview") })).toBe("Close Preview");
  });
});

describe("settings words (review fixes)", () => {
  it("unreadable settings: cause and effect (changes aren't kept), with no 'until restart'", () => {
    expect(t("settings.notice.unreadable")).toBe(
      "Couldn't read your settings; changes revert on restart",
    );
  });
  it("the % after a number field is the language's own percent sign, from the number formatter", () => {
    expect(percentUnit()).toBe("%");
    setLocale("fa", {});
    expect(percentUnit()).toBe("٪");
  });
});
