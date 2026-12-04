/**
 * The palette's entries (ui/palette/entries.ts): providers registered like the other registries,
 * the commands provider (ui/palette/commands-provider.ts), and the search the palette draws.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Command,
  registerCommand,
  registerExtensionCommand,
} from "../../src/ui/commands/registry.js";
import { registerCommandEntries } from "../../src/ui/palette/commands-provider.js";
import {
  getEntriesVersion,
  listEntries,
  type PaletteEntry,
  type PaletteProvider,
  registerPaletteProvider,
  searchEntries,
} from "../../src/ui/palette/entries.js";

const undo: (() => void)[] = [];
const keep = (off: () => void) => {
  undo.push(off);
  return off;
};
beforeEach(() => {
  keep(registerCommandEntries());
});
afterEach(() => {
  for (const off of undo.splice(0).reverse()) off();
});

const cmd = (id: string, title: string, extra: Partial<Command> = {}): Command => ({
  id,
  title,
  category: "Playback",
  run: () => {},
  ...extra,
});

const ids = (list: readonly PaletteEntry[]) => list.map((e) => e.commandId ?? e.id);

function provider(id: string, entries: PaletteEntry[], claims?: (c: string) => boolean) {
  const listeners = new Set<() => void>();
  const p: PaletteProvider = {
    id,
    entries: () => entries,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    ...(claims ? { claims } : {}),
  };
  return {
    p,
    notify: () => {
      for (const l of listeners) l();
    },
  };
}

const entry = (id: string, title: string): PaletteEntry => ({
  id,
  kind: "panel",
  title: title as PaletteEntry["title"],
  section: "Window" as PaletteEntry["section"],
  sectionOrder: 5,
  gutter: { icon: "panel" },
  opens: true,
  asks: false,
  does: () => "Shows it" as ReturnType<PaletteEntry["does"]>,
  run: () => {},
});

describe("palette providers", () => {
  it("a provider's entries are listed, and leave on unregister", () => {
    const { p } = provider("test.panels", [entry("panel:test.a", "Show Alpha")]);
    const before = getEntriesVersion();
    const off = registerPaletteProvider(p);
    expect(getEntriesVersion()).toBeGreaterThan(before);
    expect(ids(listEntries())).toContain("panel:test.a");
    off();
    expect(ids(listEntries())).not.toContain("panel:test.a");
  });

  it("a duplicate provider id throws", () => {
    keep(registerPaletteProvider(provider("test.twice", []).p));
    expect(() => registerPaletteProvider(provider("test.twice", []).p)).toThrow(/test\.twice/);
  });

  it("a provider's change is an entries change", () => {
    const { p, notify } = provider("test.notify", []);
    keep(registerPaletteProvider(p));
    const before = getEntriesVersion();
    notify();
    expect(getEntriesVersion()).toBeGreaterThan(before);
  });
});

describe("the commands provider", () => {
  it("a provider claiming window.show.* hides those commands from it", () => {
    keep(registerCommand(cmd("window.show.test", "Show Test", { category: "Window" })));
    keep(registerCommand(cmd("window.other.test", "Other Test", { category: "Window" })));
    expect(ids(listEntries())).toContain("window.show.test");
    const { p } = provider("test.claims", [], (c) => c.startsWith("window.show."));
    keep(registerPaletteProvider(p));
    expect(ids(listEntries())).not.toContain("window.show.test");
    expect(ids(listEntries())).toContain("window.other.test");
  });

  it("palette: false hides a command; an unavailable one is not listed", () => {
    keep(registerCommand(cmd("test.menuOnly", "Menu Only", { palette: false })));
    keep(registerCommand(cmd("test.never", "Never", { when: () => false })));
    keep(registerCommand(cmd("test.shown", "Shown")));
    const listed = ids(listEntries());
    expect(listed).not.toContain("test.menuOnly");
    expect(listed).not.toContain("test.never");
    expect(listed).toContain("test.shown");
  });

  it("searchEntries('') orders by section, then title", () => {
    keep(registerCommand(cmd("test.b", "Bravo", { category: "Help" })));
    keep(registerCommand(cmd("test.a", "Alpha", { category: "Help" })));
    keep(registerCommand(cmd("test.f", "Foxtrot", { category: "File" })));
    const mine = ids(searchEntries("")).filter((id) => ["test.a", "test.b", "test.f"].includes(id));
    expect(mine).toEqual(["test.f", "test.a", "test.b"]);
    const orders = searchEntries("").map((e) => e.sectionOrder);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it("searchEntries('loop') puts Loop Playback first", () => {
    keep(registerCommand(cmd("test.close", "Close Loop Region Panel")));
    keep(registerCommand(cmd("test.loop", "Loop Playback")));
    keep(registerCommand(cmd("test.follow", "Follow Output")));
    expect(searchEntries("loop")[0]?.commandId).toBe("test.loop");
  });

  it("a checked command has a check in its gutter; one without has none", () => {
    keep(registerCommand(cmd("test.on", "On Thing", { checked: () => true })));
    keep(registerCommand(cmd("test.off", "Off Thing", { checked: () => false })));
    keep(
      registerCommand(
        cmd("test.broken", "Broken Thing", {
          checked: () => {
            throw new Error("no");
          },
        }),
      ),
    );
    keep(registerCommand(cmd("test.plain", "Plain Thing")));
    const by = (id: string) => listEntries().find((e) => e.commandId === id);
    expect(by("test.on")?.gutter).toEqual({ check: true });
    expect(by("test.off")?.gutter).toEqual({ check: false });
    expect(by("test.broken")?.gutter).toEqual({ check: false });
    expect(by("test.plain")?.gutter).toBeNull();
  });

  it("an entry's does() is the command's words, else 'Runs {command}'", () => {
    keep(registerCommand(cmd("test.silent", "Silent Thing")));
    keep(
      registerCommand(
        cmd("test.wordy", "Wordy Thing", {
          get does() {
            return "Does the wordy thing" as NonNullable<Command["does"]>;
          },
        }),
      ),
    );
    const by = (id: string) => listEntries().find((e) => e.commandId === id);
    expect(by("test.silent")?.does()).toBe("Runs Silent Thing");
    expect(by("test.wordy")?.does()).toBe("Does the wordy thing");
  });

  it("an extension's command carries its source; a built-in has none", () => {
    keep(registerExtensionCommand(cmd("check-count.test", "Count Now", { source: "Check Count" })));
    keep(registerCommand(cmd("test.builtin", "Built In")));
    const by = (id: string) => listEntries().find((e) => e.commandId === id);
    expect(by("check-count.test")?.source).toBe("Check Count");
    expect(by("test.builtin")?.source).toBeUndefined();
  });

  it("an entry carries the command's keys, section and what it is", () => {
    keep(
      registerCommand(
        cmd("test.keys", "Keyed Thing", {
          shortcut: "Ctrl+Alt+J",
          altShortcuts: ["Ctrl+Alt+H"],
          opens: true,
          asks: "playhead",
        }),
      ),
    );
    const e = listEntries().find((x) => x.commandId === "test.keys");
    expect(e).toMatchObject({
      kind: "command",
      title: "Keyed Thing",
      section: "Playback",
      shortcut: "Ctrl+Alt+J",
      altShortcuts: ["Ctrl+Alt+H"],
      opens: true,
      asks: true,
    });
  });

  it("an entry runs its command", async () => {
    let runs = 0;
    keep(registerCommand(cmd("test.run", "Run Me", { run: () => void runs++ })));
    listEntries()
      .find((e) => e.commandId === "test.run")
      ?.run("palette");
    await Promise.resolve();
    expect(runs).toBe(1);
  });

  it("a command's change is an entries change", () => {
    const before = getEntriesVersion();
    keep(registerCommand(cmd("test.late", "Late")));
    expect(getEntriesVersion()).toBeGreaterThan(before);
  });
});
