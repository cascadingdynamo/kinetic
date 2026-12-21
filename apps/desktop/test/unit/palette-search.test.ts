/**
 * What the palette finds (#684), over the real commands, panels and settings with a project open
 * and a clip selected: exact words, parts of words, initials, several words, near misses, and
 * searches that should find nothing. Titles are read as shown, so a renamed command changes a row
 * here.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listEntries, searchEntries } from "../../src/ui/palette/entries.js";
import { registerBuiltInPanels } from "../../src/ui/panels/builtins.js";
import { useStore } from "../../src/ui/store.js";
import { registerBuiltIns } from "../helpers/built-in-commands.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

const offs: (() => void)[] = [];
beforeAll(async () => {
  await registerBuiltIns("windows", offs);
  registerBuiltInPanels();
  useStore.setState({
    project: { length: 300, fps: 30, load: { project: timelineDoc() } } as never,
    selection: { clips: ["b"], keyframes: ["k1"] },
  });
});
afterAll(() => {
  for (const off of offs.splice(0).reverse()) off();
  useStore.setState({ project: null });
  vi.unstubAllGlobals();
});

const find = (query: string) => searchEntries(query).map((e) => String(e.title));

describe("the palette's search", () => {
  it.each<[kind: string, query: string, first: string]>([
    ["an exact word", "split", "Split Clips at Playhead"],
    ["an exact word", "loop", "Loop Playback"],
    ["an exact word", "settings", "Settings"],
    ["an exact word", "delete", "Delete Clips"],
    ["a whole word before a part of one", "snap", "Snap in Timeline"],
    ["part of a word", "insp", "Show Inspector"],
    ["part of a word", "shortcut", "Keyboard Shortcuts"],
    ["the middle of a word", "frame", "Go to Frame…"],
    ["initials", "gtf", "Go to Frame…"],
    ["initials", "scp", "Split Clips at Playhead"],
    ["initials", "slp", "Save Layout Preset…"],
    ["word starts run together", "fullscreen", "Full Screen"],
    ["word starts run together", "newproj", "New Project…"],
    ["several words", "trim start", "Trim Start to Playhead"],
    ["several words, with others between", "split playhead", "Split Clips at Playhead"],
    ["several words, in another order", "playhead split", "Split Clips at Playhead"],
    ["several words, in another order", "frame go", "Go to Frame…"],
    ["several words, each in part", "saf fold", "Show Safe Zones Folder"],
    ["capitals and stray spaces", "  Mark   IN ", "Mark In"],
    ["letters left out", "tmln", "Show Timeline"],
    ["letters left out", "prvw", "Show Preview"],
    ["letters left out", "keybord", "Keyboard Shortcuts"],
  ])("%s: %j finds %s first", (_kind, query, first) => {
    expect(find(query)[0]).toBe(first);
  });

  it.each<[query: string, all: string[]]>([
    ["open", ["Open Project…", "Open Recent: Launch Teaser"]],
    ["gtf", ["Go to Frame…"]],
    ["delete", ["Delete Clips", "Delete and Close Gap"]],
    ["cut", ["Keyboard Shortcuts"]],
    ["safe zones", ["Safe Zones: None", "Edit Safe Zones…", "Show Safe Zones Folder"]],
  ])("%j lists only what it names", (query, all) => {
    expect(find(query)).toEqual(all);
  });

  // the last ones name things Kinetic has under other words, or not yet: no match is the honest answer
  it.each([
    "add",
    "text",
    "scene",
    "dup",
    "paly",
    "banana",
    "xyz",
    "split banana",
    "undo",
    "render",
    "magnet",
  ])("%j finds nothing", (query) => {
    expect(find(query)).toEqual([]);
  });

  it("every entry's own title finds it first", () => {
    for (const e of listEntries()) expect(searchEntries(e.title)[0]?.title).toBe(e.title);
  });
});
