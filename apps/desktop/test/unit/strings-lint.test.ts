import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { en, type Slot, type StringEntry } from "../../src/shared/strings/index.js";
import {
  ACRONYMS,
  AVOID,
  BANNED,
  BUTTON_VERBS,
  LINT_OPT_OUTS,
  type LintFinding,
  lintEntry,
  lintLocale,
  lintOptOuts,
  PROPER_NOUNS,
  SENTENCE_SLOTS,
  SLOT_CAPS,
  SMALL_WORDS,
  TITLE_SLOTS,
  titleCase,
  UK_SPELLING_ALLOWED,
  UNITS,
  US_SPELLINGS,
  WORD_RANGE,
} from "../../src/shared/strings/lint.js";

const ALL_SLOTS: Slot[] = [
  "button",
  "menu",
  "label",
  "title",
  "aria",
  "tooltip",
  "placeholder",
  "description",
  "toast",
  "emptyTitle",
  "emptyHint",
  "errorWhat",
  "errorFix",
  "confirm",
  "notice",
  "status",
  "console",
];

const entry = (slot: Slot, text: string, note = "Test entry."): StringEntry => ({
  text,
  slot,
  note,
});
const lint = (slot: Slot, text: string, note?: string): LintFinding[] =>
  lintEntry("test.key", entry(slot, text, note));
const rules = (slot: Slot, text: string): string[] => lint(slot, text).map((f) => f.rule);

describe("the rule data", () => {
  it("puts every slot in exactly one case group", () => {
    expect([...TITLE_SLOTS, ...SENTENCE_SLOTS].sort()).toEqual([...ALL_SLOTS].sort());
    expect(TITLE_SLOTS.filter((s) => SENTENCE_SLOTS.includes(s))).toEqual([]);
    expect([...TITLE_SLOTS].sort()).toEqual(["aria", "button", "label", "menu", "title"]);
  });

  it("gives every slot a length cap", () => {
    expect(Object.keys(SLOT_CAPS).sort()).toEqual([...ALL_SLOTS].sort());
    expect(SLOT_CAPS.button).toBe(24);
  });

  it("holds the guide's lists", () => {
    expect(WORD_RANGE).toEqual({ menu: [1, 4], emptyTitle: [2, 4] });
    expect(SMALL_WORDS).toContain("to");
    expect(PROPER_NOUNS).toContain("Live Checks");
    expect(BUTTON_VERBS).toContain("Reopen");
    expect(BUTTON_VERBS).not.toContain("OK");
  });
});

describe("banned and avoided words", () => {
  const banned: [string, string][] = [
    ["!", "Saved!"],
    ["—", "Saved — all of it"],
    ["emoji", "Saved 🎉"],
    ["oops", "Oops, that failed"],
    ["something went wrong", "Something went wrong"],
    ["successfully", "Layout saved successfully"],
    ["seamless", "A seamless export"],
    ["seamlessly", "Exports seamlessly"],
    ["powerful", "A powerful export"],
    ["let's", "Let's export"],
    ["let’s", "Let’s export"],
    ["unlock", "Unlock more panels"],
    ["unlocked", "Panels unlocked"],
  ];
  it.each(banned)("rejects %s as banned, with the reason", (_, text) => {
    const found = lint("description", text).filter((f) => f.rule === "banned");
    expect(found).toHaveLength(1);
    const why = BANNED.find((b) => b.pattern.test(text))?.why;
    expect(why).toBeTruthy();
    expect(found[0]?.message).toContain(why as string);
  });

  const avoided: [string, string][] = [
    ["please", "Please pick a folder."],
    ["simply", "Simply pick a folder."],
    ["just", "Just pick a folder."],
    ["easily", "Pick a folder easily."],
    ["are you sure", "Are you sure?"],
    ["click here", "Click here to open."],
    ["error: prefix", "Error: no folder."],
    ["will show here", "Projects will show here."],
    ["will appear here", "Projects will appear here."],
  ];
  it.each(avoided)("rejects %s as avoided, with the reason", (_, text) => {
    const found = lint("description", text).filter((f) => f.rule === "avoid");
    expect(found).toHaveLength(1);
    const why = AVOID.find((a) => a.pattern.test(text))?.why;
    expect(found[0]?.message).toContain(why as string);
  });

  it('allows "problem" (owner, 2026-12-01)', () => {
    expect(lint("errorFix", "Fix the problem in project.json.")).toEqual([]);
  });

  it("matches whole words only", () => {
    expect(rules("description", "Adjusts the timing.")).toEqual([]);
  });
});

describe("case", () => {
  it("checks Title Case in menus", () => {
    expect(rules("menu", "Open settings")).toEqual(["case"]);
    expect(lint("menu", "Open Settings")).toEqual([]);
    expect(lint("menu", "Go to Frame…")).toEqual([]);
    expect(lint("menu", "Save Layout Preset…")).toEqual([]);
    expect(rules("menu", "Go To Frame…")).toEqual(["case"]);
  });

  it("checks Title Case in labels", () => {
    expect(lint("label", "Interface Size")).toEqual([]);
    expect(lint("label", "Don't Ask Again")).toEqual([]);
    expect(rules("label", "Interface size")).toEqual(["case"]);
  });

  it("names the Title Case form in the message", () => {
    expect(lint("label", "Interface size")[0]?.message).toContain("Interface Size");
  });

  it("checks sentence case in toasts, empty states and errors", () => {
    expect(lint("toast", "Layout “{name}” saved")).toEqual([]);
    expect(rules("toast", "Layout Saved")).toEqual(["case"]);
    expect(lint("emptyTitle", "No project open")).toEqual([]);
    expect(rules("emptyTitle", "no project open")).toEqual(["case"]);
  });

  it("allows proper nouns and names quoted from a label in sentence case", () => {
    expect(lint("errorFix", "Check Editor Command in Settings.")).toEqual([]);
    expect(lint("errorFix", "Details are in Live Checks.")).toEqual([]);
    expect(rules("errorFix", "Check Editor Path in Settings.")).toEqual(["case"]);
  });

  it("allows a capital after a full stop, a placeholder or number first, and a file name", () => {
    expect(lint("description", "Saved. Reopen it later.")).toEqual([]);
    expect(lint("status", "{count} clips rendered")).toEqual([]);
    expect(lint("status", "24 frames dropped")).toEqual([]);
    expect(lint("status", "project.json reloaded")).toEqual([]);
  });

  it("reads the words inside plural branches", () => {
    expect(lint("status", "{n, plural, one {# error} other {# errors}}")).toEqual([]);
    expect(rules("status", "{n, plural, one {# Error} other {# errors}}")).toEqual(["case"]);
  });

  it("titleCase follows the guide", () => {
    expect(titleCase("go to frame…")).toBe("Go to Frame…");
    expect(titleCase("stop and return")).toBe("Stop and Return");
    expect(titleCase("the end of the line")).toBe("The End of the Line");
    expect(titleCase("look at")).toBe("Look At");
    expect(titleCase("close {panel}")).toBe("Close {panel}");
    expect(titleCase("open project.json")).toBe("Open project.json");
  });

  it('keeps units lower case in Title Case (copy.md: "24 fps")', () => {
    expect(UNITS).toContain("fps");
    expect(titleCase("export at 24 fps")).toBe("Export at 24 fps");
    expect(titleCase("frame rate (fps)")).toBe("Frame Rate (fps)");
    expect(lint("menu", "Export at 24 fps")).toEqual([]);
    expect(lint("label", "Frame Rate (fps)")).toEqual([]);
    expect(rules("label", "Frame Rate (Fps)")).toEqual(["case"]);
    expect(rules("description", "Plays at 24 Fps.")).toEqual(["case"]);
  });
});

describe("length and words", () => {
  it("caps a button at 24 characters", () => {
    expect(rules("button", "Show Diagnostics Folders")).toEqual([]);
    expect(rules("button", "Show Diagnostics Folderss")).toEqual(["length"]);
  });

  it("measures what the user sees: plural branches, not the ICU source", () => {
    const long = `{n, plural, one {# error} other {# errors}}, {m, plural, one {# warning} other {# warnings}}`;
    expect(long.length).toBeGreaterThan(SLOT_CAPS.status);
    expect(lint("status", long)).toEqual([]);
  });

  it("caps menu items at 4 words and needs 2 to 4 in an empty title", () => {
    expect(rules("menu", "Stop and Return to Start Point")).toEqual(["words"]);
    expect(rules("emptyTitle", "Empty")).toEqual(["words"]);
    expect(lint("emptyTitle", "Arrives in milestone 3")).toEqual([]);
    expect(lint("menu", "Close {panel}")).toEqual([]);
  });
});

describe("ellipsis and periods", () => {
  it("rejects three dots everywhere", () => {
    expect(rules("menu", "Open Project...")).toEqual(["ellipsis"]);
  });

  it("allows … only at the end of a menu item or button", () => {
    expect(lint("menu", "Open Project…")).toEqual([]);
    expect(lint("button", "Choose Folder…")).toEqual([]);
    expect(rules("toast", "Opening project…")).toEqual(["ellipsis"]);
    expect(rules("menu", "Open… Project")).toEqual(["ellipsis"]);
  });

  it("never ends a title in …: the dialog title is the command without it (copy.md)", () => {
    expect(lint("title", "Save Layout Preset")).toEqual([]);
    expect(rules("title", "Save Layout Preset…")).toEqual(["ellipsis"]);
  });

  it("needs no final period on toasts, status, console and menus", () => {
    expect(rules("toast", "Layout saved.")).toEqual(["period"]);
    expect(rules("status", "Dropping frames.")).toEqual(["period"]);
    expect(rules("console", "Opened {project}.")).toEqual(["period"]);
    expect(rules("menu", "Close Project.")).toEqual(["period"]);
  });

  it("needs a final period on both halves of an error", () => {
    expect(rules("errorWhat", "Couldn't open {folder}")).toEqual(["period"]);
    expect(lint("errorWhat", "Couldn't open {folder}.")).toEqual([]);
    expect(rules("errorFix", "Pick another folder")).toEqual(["period"]);
  });
});

describe("buttons", () => {
  it("rejects OK, Yes and Submit", () => {
    expect(rules("button", "New Project…")).toEqual([]);
    expect(rules("button", "New Thing…")).toEqual(["button-verb"]);
    expect(rules("button", "OK")).toEqual(["button-verb"]);
    expect(rules("button", "Yes")).toEqual(["button-verb"]);
    expect(rules("button", "Submit")).toEqual(["button-verb"]);
    expect(rules("button", "Submit Report")).toEqual(["button-verb"]);
  });

  it("starts with a known verb, or is Done, Later or a busy word alone", () => {
    expect(lint("button", "Reopen {project}")).toEqual([]);
    expect(lint("button", "Show Diagnostics Folder")).toEqual([]);
    expect(lint("button", "Done")).toEqual([]);
    expect(rules("button", "Done Editing")).toEqual(["button-verb"]);
    expect(lint("button", "Later")).toEqual([]);
    expect(rules("button", "Later Today")).toEqual(["button-verb"]);
    // a busy word alone, while the button's own action runs
    expect(lint("button", "Saving…")).toEqual([]);
    expect(rules("button", "Saving Now…")).toEqual(["button-verb"]);
    expect(rules("button", "Saving")).toEqual(["button-verb"]);
    // only the listed busy words
    expect(rules("button", "Setting…")).toEqual(["button-verb"]);
    expect(rules("button", "Pricing…")).toEqual(["button-verb"]);
    expect(rules("button", "Settings")).toEqual(["button-verb"]);
  });
});

describe("notes and placeholders", () => {
  it("needs a translator note", () => {
    expect(rules("label", "Interface Size").length).toBe(0);
    expect(lint("label", "Interface Size", "  ").map((f) => f.rule)).toEqual(["note"]);
  });

  it("reports text that does not parse", () => {
    expect(rules("label", "Open {project")).toEqual(["placeholders"]);
  });

  it("needs named placeholders: the parser refuses {0}", () => {
    const found = lint("errorWhat", "Couldn't open {0}.");
    expect(found.map((f) => f.rule)).toEqual(["placeholders"]);
    expect(found[0]?.message).toContain("doesn't parse");
  });
});

describe("opt-outs", () => {
  const base = { "a.b": entry("button", "OK") } as Record<string, StringEntry>;

  it("silences a listed rule for its key", () => {
    expect(lintEntry("a.b", entry("button", "OK"), { optOuts: {} })).toHaveLength(1);
    expect(
      lintEntry("a.b", entry("button", "OK"), {
        optOuts: { "a.b": { rule: "button-verb", reason: "test" } },
      }),
    ).toEqual([]);
  });

  it("silences only its own rule: another rule on the same key still fires", () => {
    const optOuts = { "a.b": { rule: "button-verb" as const, reason: "test" } };
    expect(lintEntry("a.b", entry("button", "OK!"), { optOuts }).map((f) => f.rule)).toEqual([
      "banned",
    ]);
    expect(lintEntry("a.c", entry("button", "OK"), { optOuts }).map((f) => f.rule)).toEqual([
      "button-verb",
    ]);
  });

  it("fails a stale opt-out (no such key, or the rule no longer fires) and one without a reason", () => {
    expect(lintOptOuts(base, { "a.b": { rule: "button-verb", reason: "test" } })).toEqual([]);
    expect(lintOptOuts(base, { "x.y": { rule: "case", reason: "gone" } })).toHaveLength(1);
    expect(lintOptOuts(base, { "a.b": { rule: "case", reason: "never fires" } })).toHaveLength(1);
    expect(lintOptOuts(base, { "a.b": { rule: "button-verb", reason: " " } })).toHaveLength(1);
  });

  it("has no stale opt-outs over the real file", () => {
    expect(lintOptOuts(en, LINT_OPT_OUTS)).toEqual([]);
  });
});

describe("lintLocale", () => {
  const base: Record<string, StringEntry> = {
    "a.open": entry("errorWhat", "Couldn't open {name}."),
    "a.hint": entry("description", "Kinetic fills in '{file}'."),
  };

  it("passes a translation with the same placeholders, without running the English rules", () => {
    expect(
      lintLocale("de", { "a.open": "{name} ließ sich nicht öffnen", "a.hint": "x '{file}'" }, base),
    ).toEqual([]);
  });

  it("fails an unknown key", () => {
    expect(lintLocale("de", { "a.nope": "x" }, base).map((f) => f.rule)).toEqual(["unknown-key"]);
  });

  it("fails other placeholder names", () => {
    expect(lintLocale("fr", { "a.open": "Ouvrir {nom}." }, base).map((f) => f.rule)).toEqual([
      "placeholders",
    ]);
  });

  it("reads a quoted brace as text, not a placeholder", () => {
    expect(
      lintLocale("fr", { "a.hint": "Kinetic remplit {file}." }, base).map((f) => f.rule),
    ).toEqual(["placeholders"]);
    expect(lintLocale("fr", { "a.open": "Ouvrir '{name}'." }, base).map((f) => f.rule)).toEqual([
      "placeholders",
    ]);
  });

  it("lets a translation reorder placeholders", () => {
    const two = { "a.two": entry("description", "{first} then {second}.") };
    expect(lintLocale("ja", { "a.two": "{second}、{first}。" }, two)).toEqual([]);
  });

  it("fails text that does not parse", () => {
    expect(lintLocale("fr", { "a.open": "Ouvrir {name" }, base).map((f) => f.rule)).toEqual([
      "placeholders",
    ]);
  });

  it("fails an empty translation (the UI would show nothing)", () => {
    expect(lintLocale("de", { "a.open": "" }, base).map((f) => f.rule)).toEqual(["empty"]);
    expect(lintLocale("de", { "a.open": "  " }, base).map((f) => f.rule)).toEqual(["empty"]);
  });

  it("fails a placeholder of another kind: a plain value can't become a number or a plural", () => {
    const b = {
      "a.n": entry("description", "Frame {frame}."),
      "a.num": entry("description", "Frame {frame, number}."),
      "a.p": entry("description", "{n, plural, one {# clip} other {# clips}}."),
    };
    expect(lintLocale("de", { "a.n": "Bild {frame, number}." }, b).map((f) => f.rule)).toEqual([
      "placeholders",
    ]);
    expect(
      lintLocale("de", { "a.n": "{frame, plural, one {# Bild} other {# Bilder}}" }, b).map(
        (f) => f.rule,
      ),
    ).toEqual(["placeholders"]);
    expect(lintLocale("de", { "a.num": "Bild {frame}." }, b).map((f) => f.rule)).toEqual([
      "placeholders",
    ]);
    // a number and a plural both take a number: either may stand for the other
    expect(lintLocale("ja", { "a.p": "クリップ {n, number} 個" }, b)).toEqual([]);
    expect(
      lintLocale("de", { "a.num": "{frame, plural, one {# Bild} other {# Bilder}}" }, b),
    ).toEqual([]);
  });

  it("fails a plural that lacks a form the language uses for counts", () => {
    const b = { "a.p": entry("description", "{n, plural, one {# clip} other {# clips}}.") };
    const polishShort = "{n, plural, one {# klip} other {# klipów}}";
    const polish = "{n, plural, one {# klip} few {# klipy} many {# klipów} other {# klipu}}";
    expect(lintLocale("pl", { "a.p": polishShort }, b).map((f) => f.rule)).toEqual([
      "plural-forms",
    ]);
    expect(lintLocale("pl", { "a.p": polish }, b)).toEqual([]);
    // only "other": the same words for every count, on purpose
    expect(lintLocale("pl", { "a.p": "{n, plural, other {Klipy: #}}" }, b)).toEqual([]);
    // French "many" is only for millions: counts up to 1000 need one and other
    expect(lintLocale("fr", { "a.p": "{n, plural, one {# clip} other {# clips}}" }, b)).toEqual([]);
    // =N branches don't stand in for a form
    expect(
      lintLocale("pl", { "a.p": "{n, plural, =2 {dwa} one {# klip} other {# klipów}}" }, b).map(
        (f) => f.rule,
      ),
    ).toEqual(["plural-forms"]);
  });
});

describe("the language files", () => {
  const folder = resolve(__dirname, "../../src/shared/strings/locales");
  const files = readdirSync(folder).filter((f) => f.endsWith(".json"));
  const english = en as Record<string, StringEntry>;

  it.each(files.length > 0 ? files : ["(none yet)"])("%s passes lintLocale", (file) => {
    if (file === "(none yet)") return;
    const table = JSON.parse(readFileSync(join(folder, file), "utf8"));
    expect(lintLocale(file.replace(/\.json$/, ""), table, english)).toEqual([]);
  });

  it("the test pseudo-locale passes lintLocale", () => {
    const table = JSON.parse(
      readFileSync(resolve(__dirname, "../fixtures/locales/xx.json"), "utf8"),
    );
    expect(lintLocale("xx", table, english)).toEqual([]);
  });
});

describe("more of the guide", () => {
  it("rejects an apology (Voice: never an apology)", () => {
    expect(rules("errorWhat", "Sorry, that failed.")).toEqual(["avoid"]);
    expect(rules("description", "We apologize for this.")).toEqual(["avoid"]);
    expect(rules("description", "We apologise for this.")).toEqual(["avoid"]);
  });

  it('rejects "Toggle" in a menu item: name the state, checked when on (E02)', () => {
    expect(rules("menu", "Toggle Full Screen")).toEqual(["avoid"]);
    expect(lint("menu", "Full Screen")).toEqual([]);
    expect(lint("tooltip", "Toggles the safe zones")).toEqual([]);
  });

  it('rejects "you" and "your" in names; sentences may use them', () => {
    expect(rules("label", "Your Projects")).toEqual(["avoid"]);
    expect(rules("title", "Projects for You")).toEqual(["avoid"]);
    expect(rules("button", "Show Your Folder")).toEqual(["avoid"]);
    expect(lint("description", "Runs when you open a project.")).toEqual([]);
  });

  it('rejects "coming soon"', () => {
    expect(rules("emptyTitle", "Coming soon")).toEqual(["avoid"]);
  });

  it('rejects facts glued with " · "', () => {
    expect(rules("status", "{errors} errors · {warnings} warnings")).toEqual(["avoid"]);
  });

  it("makes a confirmation ask: it ends with ?", () => {
    expect(rules("confirm", "Replace layout “{name}”")).toEqual(["period"]);
    expect(lint("confirm", "Replace layout “{name}”?")).toEqual([]);
  });

  it("puts no final period on names and empty titles", () => {
    expect(rules("label", "Interface Size.")).toEqual(["period"]);
    expect(rules("title", "Appearance.")).toEqual(["period"]);
    expect(rules("aria", "Close.")).toEqual(["period"]);
    expect(rules("button", "Save.")).toEqual(["period"]);
    expect(rules("emptyTitle", "No project open.")).toEqual(["period"]);
  });

  it("rejects empty text, and only says that", () => {
    expect(rules("label", "")).toEqual(["empty"]);
    expect(rules("errorWhat", "  ")).toEqual(["empty"]);
    expect(rules("emptyTitle", "")).toEqual(["empty"]);
  });

  it("asks for typographic quotes around names, once", () => {
    expect(rules("toast", 'Layout "{name}" saved')).toEqual(["quotes"]);
    expect(rules("toast", 'Layout "Review" saved')).toEqual(["quotes"]);
    expect(lint("toast", "Layout “{name}” saved")).toEqual([]);
    expect(lint("errorWhat", "Couldn't open {folder}.")).toEqual([]);
  });

  it("keeps a tooltip to one sentence", () => {
    expect(lint("tooltip", "Frame size and aspect ratio")).toEqual([]);
    expect(lint("tooltip", "Shows the frame size.")).toEqual([]);
    expect(rules("tooltip", "Shows the frame size. Click to copy it.")).toEqual(["sentences"]);
    expect(lint("tooltip", "Opens project.json in the editor.")).toEqual([]);
  });
});

describe("edge cases", () => {
  it("allows a capital after a question mark", () => {
    expect(lint("description", "Replace it? Then save.")).toEqual([]);
  });

  it('avoids "Error:" only as a prefix', () => {
    expect(lint("description", "Shows the error: what failed.")).toEqual([]);
    expect(rules("description", "Error: what failed.")).toEqual(["avoid"]);
  });

  it("checks an =N branch with its own number", () => {
    expect(rules("status", "{n, plural, =7 {Seven Apples} other {# apples}}")).toEqual(["case"]);
  });

  it("measures numbers with their thousands separator", () => {
    // 100 shows as 23 characters, 1,000 as 25.
    expect(rules("button", "Render Frames Up to {n, number}")).toEqual(["length"]);
  });

  it("counts characters, not UTF-16 units", () => {
    const text = "Show Diagnostics Folder𝐬";
    expect(text.length).toBe(25);
    expect(lint("button", text)).toEqual([]);
  });

  it("measures a text placeholder as its {name}", () => {
    expect(lint("button", "Reopen {projectNameHere}")).toEqual([]);
    expect(rules("button", "Reopen {projectNameHereX}")).toEqual(["length"]);
  });

  it("matches the longest quoted name first", () => {
    // "Include Output" is a label; "Output" alone would leave "Include" capitalised.
    expect(lint("errorFix", "Turn on Include Output in Settings.")).toEqual([]);
  });

  it('keeps "via" low in Title Case', () => {
    expect(titleCase("export via command line")).toBe("Export via Command Line");
  });

  it("forms mixed branches when two plurals sit side by side", () => {
    // Same-number samples give at most 21 characters; one + other gives 38.
    const text =
      "{a, plural, one {Long Name Here One} other {X}} {b, plural, one {Y} other {Other Long Name Two}}";
    expect(rules("label", text)).toEqual(["length"]);
  });
});

describe("capitals, console quotes, abbreviations and key names", () => {
  it("suggests a lower-case unit for a unit written in capitals (R1)", () => {
    expect(titleCase("Target FPS")).toBe("Target fps");
    expect(rules("label", "Target FPS")).toEqual(["case"]);
    expect(lint("label", "Target FPS")[0]?.message).toContain('"Target fps"');
  });

  it("leaves an acronym that spells a unit alone (R1)", () => {
    expect(titleCase("Open in MS Paint")).toBe("Open in MS Paint");
    expect(lint("menu", "Open in MS Paint")).toEqual([]);
  });

  it("keeps px and ms lower case in Title Case", () => {
    expect(UNITS).toEqual(expect.arrayContaining(["fps", "px", "ms"]));
    expect(titleCase("snap grid (px)")).toBe("Snap Grid (px)");
    expect(titleCase("delay (ms)")).toBe("Delay (ms)");
    expect(lint("label", "Snap Grid (px)")).toEqual([]);
    expect(rules("label", "Snap Grid (Px)")).toEqual(["case"]);
  });

  it("keeps screen points lower case in labels", () => {
    expect(lint("label", "pt")).toEqual([]);
    expect(titleCase("screen width (Pt)")).toBe("Screen Width (pt)");
  });

  it("never asks for typographic quotes in console text (R2)", () => {
    expect(lint("console", 'project.json: "fps" must be a number')).toEqual([]);
  });

  it("leaves quotes on a command line alone (R2)", () => {
    expect(lint("description", 'For example: code --goto "{file}:{line}"')).toEqual([]);
    expect(lint("description", 'For example: code --goto "{file}"')).toEqual([]);
    expect(lint("description", 'For example: kate -l "{line}" "{file}"')).toEqual([]);
  });

  it("exempts quotes only for a clear command line (M6)", () => {
    expect(rules("description", 'Set it to "on" in the -x mode.')).toEqual(["quotes"]);
  });

  it("reads a command with a +line argument as a command line", () => {
    expect(lint("description", 'Run: nvim +{line} "{file}"')).toEqual([]);
  });

  it("asks for typographic quotes around a quoted command name", () => {
    expect(rules("description", 'Like "code -g" in VS Code.')).toEqual(["quotes"]);
  });

  it("reads more ways of naming a key (R-M1)", () => {
    for (const text of [
      "Use Shift to snap.",
      "Drag with Alt to copy.",
      "Hold down Shift to snap.",
      "Hit Space to play.",
      "Click with Ctrl held.",
      "Step with the arrow keys or Space.",
      "Press J, K or L to shuttle.",
      "Pans the view on Space+Drag.",
      "Saves with Tab and Escape.",
      "Press Home or End to jump.",
      "Press PageUp or PageDown to page.",
      "Press F5 or F12 to reload.",
      "Press Return to confirm.",
    ])
      expect(lint("description", text), text).toEqual([]);
    expect(rules("errorWhat", "Couldn't Delete the preset.")).toEqual(["case"]);
    expect(rules("description", "Use the Tool here.")).toEqual(["case"]);
  });

  it("flags shouting: an all-caps word is an acronym only when it looks like one", () => {
    for (const text of [
      "Shows the PDF report.",
      "Exports a GIF file.",
      "Encodes HEVC video.",
      "Opens the API docs.",
    ])
      expect(lint("description", text), text).toEqual([]);
    expect(ACRONYMS).toContain("API");
    for (const text of ["Drafts captions with AI.", "Reads the EXIF date.", "Shows the clip UUID."])
      expect(lint("description", text), text).toEqual([]);
    expect(rules("description", "This is IMPORTANT for you.")).toEqual(["case"]);
    expect(rules("errorWhat", "Couldn't READ the file.")).toEqual(["case"]);
  });

  it("still asks for typographic quotes around a name (R2)", () => {
    expect(rules("toast", 'Layout "{name}" saved')).toEqual(["quotes"]);
    expect(rules("toast", 'Layout "Review Cut" saved')).toEqual(["quotes"]);
  });

  it('does not split a tooltip at "e.g." or "i.e." (R3)', () => {
    expect(lint("tooltip", "Opens your editor, e.g. VS Code.")).toEqual([]);
    expect(lint("tooltip", "Snaps to frames, i.e. Kinetic rounds the time.")).toEqual([]);
    expect(rules("tooltip", "Opens your editor. Kinetic waits.")).toEqual(["sentences"]);
  });

  it('allows no capital after "e.g." in sentence case (R3)', () => {
    expect(rules("description", "Opens an editor, e.g. This one.")).toEqual(["case"]);
  });

  it("treats key names as proper nouns in sentence case (R4)", () => {
    for (const key of ["Shift", "Ctrl", "Alt", "Cmd", "Esc", "Tab", "Enter", "Space"])
      expect(lint("tooltip", `Hold ${key} for steps of 10`)).toEqual([]);
    expect(lint("description", "Press Delete or Backspace to remove the clip.")).toEqual([]);
    expect(lint("description", "Press Shift+ArrowLeft to step back 10 frames.")).toEqual([]);
    expect(lint("description", "Press Ctrl+K for the palette.")).toEqual([]);
    expect(lint("description", "Press Left Arrow to step back one frame.")).toEqual([]);
    expect(lint("description", "The Tab key moves the focus.")).toEqual([]);
    expect(lint("tooltip", "Snaps to frames (Shift: off)")).toEqual([]);
    expect(rules("description", "Hold Shift for Steps.")).toEqual(["case"]);
  });

  it("treats a key name as a word outside a key context (M6)", () => {
    expect(rules("errorWhat", "Couldn't Delete the preset.")).toEqual(["case"]);
    expect(rules("description", "Opens a new Tab.")).toEqual(["case"]);
  });

  it("keeps all-caps acronyms in sentence case, but not units (M6)", () => {
    expect(lint("description", "Shows the PDF report.")).toEqual([]);
    expect(lint("description", "Exports a GIF file.")).toEqual([]);
    expect(rules("description", "Plays at 24 FPS.")).toEqual(["case"]);
  });

  it("asks for nothing around a straight-quoted symbol (N9)", () => {
    expect(lint("description", 'Type "-" to clear it.')).toEqual([]);
  });

  it('rejects "Toggle" only at the start of a menu item', () => {
    expect(lint("menu", "Show Toggle Bar")).toEqual([]);
  });

  it('rejects "you" in an accessible name', () => {
    expect(rules("aria", "Projects for You")).toEqual(["avoid"]);
  });
});

/** The 30 exemplars the owner approved (plan appendix), verbatim, with their slots. */
const EXEMPLARS: [string, Slot, string][] = [
  ["E01", "menu", "Open Project…"],
  ["E02", "menu", "Full Screen"],
  ["E03", "menu", "Play Reverse"],
  ["E04", "menu", "Stop and Return"],
  ["E05", "button", "Show Diagnostics Folder"],
  ["E06", "button", "Reopen {project}"],
  ["E07", "tooltip", "Frame size and aspect ratio"],
  ["E08", "aria", "Close"],
  ["E09", "aria", "Close {panel}"],
  ["E10", "aria", "Frame {frame, number}, {time}"],
  ["E11", "emptyTitle", "No project open"],
  ["E11", "emptyHint", "Open a project folder, or drop one here."],
  ["E12", "emptyTitle", "No output yet"],
  ["E13", "emptyTitle", "All checks pass"],
  ["E13", "emptyHint", "Checks project.json and every component."],
  ["E14", "emptyTitle", "Arrives in milestone 3"],
  ["E15", "emptyTitle", "No recent projects"],
  ["E16", "errorWhat", "Couldn't open {folder}."],
  ["E16", "errorFix", "Pick a folder with a project.json file."],
  ["E17", "errorWhat", "Project settings are invalid."],
  ["E17", "errorFix", "Set fps and durationFrames in project.json."],
  ["E18", "errorWhat", "Couldn't start the editor ({command})."],
  ["E18", "errorFix", "Check Editor Command in Settings."],
  ["E19", "errorWhat", "Internal error."],
  // E19's fix was "Details are in Output."; the owner's release-3 term decision made it "see Output"
  ["E19", "errorFix", "See Output for the reason."],
  ["E19", "button", "Show Diagnostics Folder"],
  ["E20", "errorWhat", "That's a file."],
  ["E20", "errorFix", "Drop the project folder instead."],
  ["E21", "toast", "Layout “{name}” saved"],
  ["E22", "console", "{count, plural, one {# component rebuilt} other {# components rebuilt}}"],
  ["E23", "errorWhat", "Couldn't save Interface Size."],
  ["E23", "errorFix", "It resets when Kinetic restarts."],
  ["E24", "button", "Replace"],
  ["E24", "description", "Replaces the saved “{name}” layout."],
  ["E26", "status", "Dropping frames"],
  [
    "E27",
    "status",
    "{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}",
  ],
  ["E29", "description", "Kinetic fills in '{file}' and '{line}'."],
  ["E30", "description", "Frames {first}–{last} ({duration} at {fps} fps)"],
];

describe("the owner's exemplars", () => {
  it("covers every exemplar with text (E25 and E28 are no text)", () => {
    const ids = new Set(EXEMPLARS.map(([id]) => id));
    expect(ids.size).toBe(28);
    expect(ids.has("E25") || ids.has("E28")).toBe(false);
  });

  it.each(EXEMPLARS)("%s (%s) passes: %s", (id, slot, text) => {
    expect(lintEntry(`exemplar.${id.toLowerCase()}`, entry(slot, text))).toEqual([]);
  });
});

/**
 * Wordings the owner rejected (release 3): a rule change that lets one back in fails here. Each
 * names the rule that must catch it.
 */
const REJECTED: [Slot, string, LintFinding["rule"]][] = [
  [
    "description",
    "You changed the same values after this change. Undoing it also undoes yours.",
    "vague",
  ],
  ["notice", "Changes last until you quit", "vague"],
  ["toast", "Using your settings backup, but changes won't be saved", "vague"],
  ["confirm", "Undo both changes?", "confirm-names"],
  ["confirm", "Save over their change?", "confirm-names"],
  ["button", "Keep Theirs", "vague"],
  // the rejected sentence with its words swapped for synonyms (review of the copy round, I6)
  [
    "description",
    "You changed those values after that edit. Undoing it also undoes yours.",
    "vague",
  ],
  [
    "description",
    "An agent changed these values later. Undoing it also undoes their changes.",
    "vague",
  ],
  ["confirm", "Undo both edits? {x}", "confirm-names"],
  ["confirm", "Replace these settings? {count} changed", "confirm-names"],
];

describe("the owner's rejected wordings", () => {
  it.each(REJECTED)("%s fails: %s (%s)", (slot, text, rule) => {
    expect(rules(slot, text)).toContain(rule);
  });
});

describe("vague speak (copy.md, Voice)", () => {
  it("rejects stand-ins for what the app knows", () => {
    for (const text of [
      "The same settings were changed.",
      "Settings changed elsewhere.",
      "Some settings use their defaults.",
      "Undoing it also undoes theirs.",
      "It may have been deleted.",
      "Moves the view a little to the left.",
      "Undo history starts fresh.",
      "Showing the last good version.",
      "Can't open several items.",
    ])
      expect(rules("description", text), text).toContain("vague");
  });

  it("rejects whose-words in names and questions only", () => {
    expect(rules("button", "Save Mine")).toContain("vague");
    expect(rules("description", "Undoing yours also undoes {agent}'s.")).not.toContain("vague");
  });

  it("rejects the class of stand-ins, not one sentence: this/that/these/those/their + change/edit/value/setting", () => {
    for (const text of [
      "Undoes this edit.",
      "Those values changed.",
      "These settings reset.",
      "Their edits stay.",
      "The same edit came back.",
      "The other edits stay.",
      "Undoing it also undoes the next one.",
    ])
      expect(rules("description", text), text).toContain("vague");
    // a single value or setting is a stand-in where a message reports or asks about it; in a
    // description it is the one the reader is looking at (re-review N2)
    for (const slot of ["toast", "notice", "confirm"] as const)
      expect(rules(slot, "That setting is locked"), slot).toContain("vague");
  });

  /** Concrete text an extension may well register (it gets no opt-outs): each must pass
      (re-review of the copy round, N2). */
  const EXTENSION_TEXT: [Slot, string][] = [
    ["description", "Turn this setting on to show the grid."],
    ["description", "Shows this value in the status bar."],
    ["description", "That value must be a number."],
    ["tooltip", "Copy that value"],
    ["confirm", "Reset all settings to their defaults?"],
    // the reviewer's "Reset Snapping settings…" with the section as a placeholder: a capital
    // mid-sentence is the case rule's business
    ["confirm", "Reset {section} settings to their defaults?"],
  ];
  it.each(EXTENSION_TEXT)("leaves alone concrete extension text: %s %s", (slot, text) => {
    expect(rules(slot, text)).toEqual([]);
  });

  it("lets a question name its object through a placeholder that follows the stand-in", () => {
    expect(rules("confirm", "Undo “{name}” and {agent}'s “{later}”?")).not.toContain(
      "confirm-names",
    );
    expect(rules("confirm", "Replace this layout “{name}”?")).not.toContain("confirm-names");
    expect(rules("confirm", "Undo both? {name}")).toContain("confirm-names");
    // the placeholder names the replacement, not "it" (re-review N2)
    expect(rules("confirm", "Replace it with {name}?")).toContain("confirm-names");
    expect(rules("confirm", "Replace “{old}” with {name}?")).not.toContain("confirm-names");
  });

  it("passes the concrete forms", () => {
    for (const text of [
      "{agent} changed {values} after you. Undoing yours also undoes {agent}'s.",
      "An agent changed {values} after you. Undoing yours also undoes the agent's.",
      "Sorts in case-sensitive order.",
      "Couldn't read your settings; changes revert on restart.",
      "Pans the Preview left by one step.",
    ])
      expect(rules("description", text), text).toEqual([]);
  });
});

describe("one term per thing", () => {
  it("asks for the chosen term", () => {
    expect(rules("errorFix", "Details are in Output.")).toEqual(["terms"]);
    expect(rules("toast", "Extension didn't start; Output says why")).toEqual(["terms"]);
    expect(rules("errorWhat", "Project folder is gone.")).toEqual(["terms"]);
    expect(rules("label", "Remove Key")).toEqual(["terms"]);
    expect(rules("errorWhat", "Enter a name.")).toEqual(["terms"]);
    expect(rules("menu", "Undo Others' Change")).toEqual(["terms"]);
    expect(rules("description", "Takes back a change an agent or another program made")).toEqual([
      "terms",
    ]);
  });

  it("leaves the keyboard's keys and other uses alone", () => {
    expect(rules("description", "Press the Tab key.")).toEqual([]);
    // an extension's setting may well need these (review of the copy round, I7)
    expect(rules("label", "API Key")).toEqual([]);
    expect(rules("label", "License Key")).toEqual([]);
    expect(rules("label", "Hot Key")).toEqual([]);
    expect(rules("label", "Add Key")).toEqual(["terms"]);
    expect(rules("label", "Delete Keys")).toEqual(["terms"]);
    expect(rules("menu", "Close Others")).toEqual([]);
    expect(rules("errorFix", "See Output for the reason.")).toEqual([]);
  });
});

describe("one apostrophe and named questions", () => {
  it("rejects a curly apostrophe", () => {
    expect(rules("toast", "Couldn’t save")).toEqual(["apostrophe"]);
    expect(rules("toast", "Couldn't save")).toEqual([]);
  });

  it("asks a question that names its object", () => {
    expect(rules("confirm", "Undo “{name}” and {agent}'s “{later}”?")).toEqual([]);
    expect(rules("confirm", "Delete these clips?")).toContain("confirm-names");
  });
});

describe("US spelling", () => {
  const uk: [string, string][] = [
    ["colour", "Background colour"],
    ["Colours", "Colours"],
    ["coloured", "A coloured frame"],
    ["centre", "Centre the clip"],
    ["behaviour", "Playback behaviour"],
    ["grey", "Grey out the clip"],
    ["greyed", "The item is greyed out."],
    ["maximise", "Maximise"],
    ["organise", "Organise the panels"],
    ["initialising", "Initialising the preview"],
    ["cancelled", "Render cancelled"],
    ["cancelling", "Cancelling the render"],
    ["analyse", "Analyse the clip"],
  ];
  it.each(uk)("flags %s and names the US spelling", (_, text) => {
    const found = lint("description", text).filter((f) => f.rule === "spelling");
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/US spelling/);
  });

  it("leaves words that are ambiguous in UK use alone", () => {
    for (const text of [
      "Open the licence",
      "Open the license",
      "A fair judgement",
      "Review judgment",
    ])
      expect(rules("description", text)).not.toContain("spelling");
  });

  it("reads the translator note too", () => {
    const found = lintEntry("k", entry("label", "Gray", "Row label, greyed out when idle."));
    expect(found.map((f) => f.rule)).toEqual(["spelling"]);
  });

  it("passes the US spellings", () => {
    for (const text of ["Background color", "Center the clip", "Canceled", "Maximize", "Gray"])
      expect(rules("description", text)).not.toContain("spelling");
  });

  it("matches whole words only", () => {
    // "Cancel" is the same in both; "greyhound", "licenced" aside, other words are not touched
    expect(rules("description", "Cancel the render. Promise the exercise a rise.")).toEqual([]);
  });

  it("skips the words on the allow-list", () => {
    expect(UK_SPELLING_ALLOWED).toEqual(expect.any(Array));
    const e = entry("label", "Greyhound Colour");
    expect(lintEntry("k", e).map((f) => f.rule)).toContain("spelling");
    expect(
      lintEntry("k", e, { spellingAllowed: ["colour", "greyhound"] }).map((f) => f.rule),
    ).not.toContain("spelling");
  });

  it("lists each US word with its UK twin for the en-GB guard", () => {
    for (const { us, uk: ukPattern } of US_SPELLINGS) {
      expect(us).toBeInstanceOf(RegExp);
      expect(ukPattern).toBeInstanceOf(RegExp);
    }
    expect(US_SPELLINGS.some((s) => s.us.test("Color"))).toBe(true);
  });
});

describe("the English strings file", () => {
  it("passes the lint", () => {
    expect(Object.entries(en).flatMap(([k, e]) => lintEntry(k, e))).toEqual([]);
  });
});
