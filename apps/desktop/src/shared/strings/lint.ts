import { en } from "./en/index.js";
import { checkMessage, formatMessage, type PlaceholderKind } from "./format.js";
import type { Slot, StringEntry } from "./types.js";

/**
 * The copy lint: docs/guide/copy.md as code. Run as a unit test over the English file and, later,
 * at run time over extension strings. Every rule's data is below; change a cap or a list there
 * (docs/guide/strings.md, "The copy lint").
 */

export interface LintFinding {
  key: string;
  rule:
    | "banned"
    | "avoid"
    | "length"
    | "words"
    | "case"
    | "ellipsis"
    | "period"
    | "button-verb"
    | "note"
    | "placeholders"
    | "unknown-key"
    | "plural-forms"
    | "empty"
    | "quotes"
    | "sentences"
    | "no-words"
    | "spelling"
    | "vague"
    | "terms"
    | "apostrophe"
    | "confirm-names";
  message: string;
}

type Rule = LintFinding["rule"];

/** Slots that name things: Title Case. */
export const TITLE_SLOTS: readonly Slot[] = ["menu", "button", "label", "title", "aria"];

/** Slots that say things: sentence case. */
export const SENTENCE_SLOTS: readonly Slot[] = [
  "tooltip",
  "description",
  "placeholder",
  "emptyTitle",
  "emptyHint",
  "errorWhat",
  "errorFix",
  "toast",
  "confirm",
  "notice",
  "status",
  "console",
];

/** The most characters a slot's text may have, as shown (a plural counts per branch). */
export const SLOT_CAPS: Record<Slot, number> = {
  button: 24,
  menu: 32,
  label: 32,
  title: 40,
  aria: 48,
  placeholder: 40,
  emptyTitle: 32,
  emptyHint: 72,
  errorWhat: 72,
  errorFix: 72,
  toast: 64,
  confirm: 64,
  tooltip: 80,
  status: 80,
  description: 120,
  notice: 120,
  console: 200,
};

/** Fewest and most words. A placeholder counts as one word; "…" is not a word. */
export const WORD_RANGE: Partial<Record<Slot, [number, number]>> = {
  menu: [1, 4],
  emptyTitle: [2, 4],
};

export const BANNED: { pattern: RegExp; why: string }[] = [
  { pattern: /!/, why: "the app doesn't shout or cheer" },
  { pattern: /—/, why: "an aside belongs in a second sentence or nowhere" },
  { pattern: /\p{Extended_Pictographic}/u, why: "icons come from the icon set, not emoji" },
  { pattern: /\boops\b/i, why: "say what failed" },
  { pattern: /something went wrong/i, why: "say what failed" },
  { pattern: /\bsuccessfully\b/i, why: "a past-tense verb already says it worked" },
  { pattern: /\bseamless(ly)?\b/i, why: "marketing, not UI" },
  { pattern: /\bpowerful\b/i, why: "marketing, not UI" },
  { pattern: /\blet['’]s\b/i, why: "marketing, not UI" },
  { pattern: /\bunlock(s|ed|ing)?\b/i, why: "marketing, not UI" },
];

export const AVOID: { pattern: RegExp; why: string }[] = [
  { pattern: /\bplease\b/i, why: "never please: state the fact and the next step" },
  { pattern: /\bsimply\b/i, why: "filler: it may not be simple for the reader" },
  { pattern: /\bjust\b/i, why: "filler: it may not be simple for the reader" },
  { pattern: /\beasily\b/i, why: "filler: it may not be easy for the reader" },
  { pattern: /are you sure/i, why: "confirm only what can't be undone, by naming the action" },
  { pattern: /click here/i, why: "name the action instead" },
  { pattern: /^error:/i, why: "the icon says it is an error" },
  { pattern: /will (show|appear) here/i, why: "say the state, not a promise" },
  { pattern: /\bsorry\b/i, why: "never an apology: say what failed and what to do" },
  { pattern: /\bapologi[sz]e/i, why: "never an apology: say what failed and what to do" },
  { pattern: /coming soon/i, why: "no promises inside a working panel" },
  {
    pattern: / · /,
    why: "one message per combination, or a list formatter, never words glued with ' · '",
  },
];

/** Avoided in some slots only. */
export const SLOT_AVOID: Partial<Record<Slot, { pattern: RegExp; why: string }[]>> = {
  menu: [
    { pattern: /^toggle\b/i, why: 'name the state, checked when on ("Full Screen")' },
    { pattern: /\byour?\b/i, why: "names don't address the user" },
  ],
  button: [{ pattern: /\byour?\b/i, why: "names don't address the user" }],
  label: [{ pattern: /\byour?\b/i, why: "labels don't address the user" }],
  title: [{ pattern: /\byour?\b/i, why: "names don't address the user" }],
  aria: [{ pattern: /\byour?\b/i, why: "names don't address the user" }],
};

/**
 * Vague speak (copy.md, Voice): a stand-in where the app knows the thing (which values, which
 * change, whose, how many), a hedge, or a soft effect. Name the thing through a placeholder, state
 * the fact. `slots` limits a pattern to some slots.
 */
export const VAGUE: { pattern: RegExp; why: string; slots?: readonly Slot[] }[] = [
  {
    pattern: /\bthe same (values?|things?|items?|settings?|changes?|edits?)\b/i,
    why: 'name the values (a placeholder), not "the same" ones',
  },
  {
    // the class, not one sentence: any demonstrative or "their" standing in for a change the app
    // could name ("that edit", "their changes"), in every slot
    pattern: /\b(this|that|these|those|their|the other) (changes?|edits?)\b/i,
    why: "name the change (a placeholder)",
  },
  {
    // a set of values the app could list ("those values", "their settings"), in every slot
    pattern: /\b(these|those|their|the other) (values|settings|items)\b/i,
    why: "name the values (a placeholder), or say how many",
  },
  {
    // one value as a stand-in where a message reports or asks about it ("That setting is
    // locked"); a description or tooltip of a setting may say "this setting": the reader is
    // looking at it (re-review N2)
    pattern: /\b(this|that|the other) (value|setting|item)\b/i,
    slots: ["toast", "notice", "confirm"],
    why: "name the value (a placeholder)",
  },
  {
    pattern: /\b(undoing|undoes|undo) it\b/i,
    why: "name what is undone (a placeholder or whose: “yours”, “{agent}'s”), not “it”",
  },
  { pattern: /\btheirs\b/i, why: "say whose: name the agent or program" },
  {
    pattern: /\b(mine|theirs|yours|ours)\b/i,
    slots: ["button", "menu", "label", "title", "aria", "confirm"],
    why: "a name or a question says what, not whose",
  },
  { pattern: /^some\b/i, why: "say how many (a plural), or which" },
  {
    pattern: /\bsome (settings|items|values|changes|files|options)\b/i,
    why: "say how many (a plural), or which",
  },
  {
    pattern: /\b(something|somewhere|elsewhere|someone|somehow)\b/i,
    why: "name the thing, the place or who",
  },
  { pattern: /\b(may|might|could) (have|be|not)\b/i, why: "a hedge: state the fact" },
  // not "in case-sensitive order"
  { pattern: /\bin case\b(?!-)/i, why: "a hedge: state the cause" },
  { pattern: /\b(possibly|perhaps|probably|maybe)\b/i, why: "a hedge: state the fact" },
  {
    pattern: /\b(won['’]t|can['’]t|couldn['’]t) be saved\b/i,
    why: 'a vague effect: say what happens ("revert on restart")',
  },
  { pattern: /\bmay not work\b/i, why: "a vague effect: say what fails" },
  {
    pattern: /\buntil you (quit|restart|close)\b/i,
    why: 'a vague effect: say what happens ("revert on restart")',
  },
  { pattern: /\ba (little|bit)\b/i, why: "soft: give the amount or the step" },
  { pattern: /\bon (its|their) own\b/i, why: "soft: say who or what does it" },
  { pattern: /\bstarts? fresh\b/i, why: 'an idiom: say what happens ("is cleared")' },
  { pattern: /\bfull protection\b/i, why: "abstract: say what is protected" },
  { pattern: /\blast good\b/i, why: "soft: say which version" },
  { pattern: /\brecent(ly)? changes?\b/i, why: "say which changes (since when)" },
  { pattern: /\bset aside\b/i, why: "say where they went" },
  { pattern: /\bbetter\b/i, why: "a soft claim: say what fits or fails" },
  { pattern: /\bseveral\b/i, why: "say how many (a plural)" },
];

/**
 * One term per thing (copy.md, Voice): a rejected wording and the term to use. Case-sensitive
 * where the capital matters ("Key" the name, not "key" the keyboard key).
 */
export const TERMS: { pattern: RegExp; use: string }[] = [
  {
    pattern:
      /\bdetails are in (output|the diagnostics folder)\b|\boutput says why\b|\breasons are in output\b|\boutput lists\b/i,
    use: '"see Output"',
  },
  { pattern: /\bgone\b/i, use: '"missing"' },
  {
    // the animation sense only: a verb on a Key ("Add Key", "Delete Keys"); "API Key", "License
    // Key" and "Hot Key" are other things an extension's setting may need
    pattern: /\b(Add|Remove|Change|Set|Move|Delete|Copy|Paste|Clear) Keys?\b/,
    use: '"Keyframe" (an animation key); "key" only for a keyboard key',
  },
  { pattern: /^Enter an?\b/, use: '"Type a…", as every other text field' },
  {
    pattern: /\bothers['’]|\bby others\b|\ban agent or another program\b/i,
    use: '"Agents": the second track and its changes (owner, release 3)',
  },
];

/** The one apostrophe character of the English file. */
export const APOSTROPHE = "'";
/** Apostrophes the English file doesn't use. */
const OTHER_APOSTROPHES = /[’‘ʼ]/;

/**
 * A confirmation whose object is a pronoun or a demonstrative, with no placeholder naming the
 * thing: "Undo both changes?", "Save over their change?" ("their" only before a change or an
 * edit: "Reset all settings to their defaults?" names what it acts on). A placeholder elsewhere in the question
 * doesn't excuse it ("Undo both edits? {x}"); only one that follows the word within its clause,
 * three words at most ("Replace this layout “{name}”?").
 */
const CONFIRM_STAND_IN =
  /\b(both|these|those|this|that|it|them|their(?= (?:changes?|edits?)\b))\b/gi;
/** Up to three words, then the placeholder; never across "with" or "by", after which a
    placeholder names something else ("Replace it with {name}?": the replacement, not "it"). */
const NAMED_AFTER = /^(?:\s+(?!(?:with|by)\b)[^\s?.!;:{“]+){0,3}\s*“?\{/i;

/** True when a stand-in word in `text` has no placeholder naming its thing right after it. */
function unnamedStandIn(text: string): boolean {
  for (const m of text.matchAll(CONFIRM_STAND_IN))
    if (!NAMED_AFTER.test(text.slice(m.index + m[0].length))) return true;
  return false;
}

/** Not capitalised in Title Case unless first or last. */
export const SMALL_WORDS: readonly string[] = [
  "a",
  "an",
  "the",
  "and",
  "or",
  "nor",
  "but",
  "to",
  "of",
  "in",
  "on",
  "at",
  "by",
  "for",
  "as",
  "via",
  "with",
  "from",
];

/** Units, always lower case, Title Case included ("Export at 24 fps", copy.md Numbers and units). */
export const UNITS: readonly string[] = ["fps", "px", "pt", "ms", "s", "fr"];

/**
 * Units people write in capitals by habit ("FPS"): in capitals they are still the unit, and the
 * fix is lower case. Any other all-caps word is an acronym and keeps its case ("MS Paint").
 */
export const UNITS_IN_CAPS: readonly string[] = ["fps"];

/**
 * All-caps words that are acronyms though they don't look like one (more than one vowel): the
 * list to extend. A word of 2 to 5 capitals with at most one vowel (PDF, GIF, HEVC, URL, HTTP)
 * passes without being listed; any other all-caps word is shouting ("IMPORTANT", "READ").
 */
export const ACRONYMS: readonly string[] = [
  "AI",
  "API",
  "UI",
  "GUI",
  "IO",
  "OS",
  "AAC",
  "AVI",
  "AVIF",
  "EXIF",
  "HEIC",
  "ICO",
  "IEEE",
  "OEM",
  "UUID",
];

/** 2 to 5 capitals with at most one vowel: PDF, GIF, HEVC, but not READ or IMPORTANT. */
function looksLikeAcronym(letters: string): boolean {
  return letters.length <= 5 && (letters.match(/[AEIOU]/g) ?? []).length <= 1;
}

/**
 * Key names, written as the keyboard shows them. In sentence case they keep their capital only in
 * a key context: a shortcut ("Ctrl+K", "Space+Drag"), a list after press, hold (down), release,
 * tap, hit, use or with ("Press Delete or Backspace", "Drag with Alt", "Press J, K or L"), a list
 * after "keys" ("the arrow keys or Space"), and before "key", "held" or a colon ("the Tab key",
 * "with Ctrl held", "Shift: off").
 * Elsewhere they are words ("Couldn't delete the preset").
 */
export const KEY_NAMES: readonly string[] = [
  "Shift",
  "Ctrl",
  "Alt",
  "Cmd",
  "Esc",
  "Escape",
  "Tab",
  "Enter",
  "Return",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  "Space",
  "Delete",
  "Backspace",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Left Arrow",
  "Right Arrow",
  "Up Arrow",
  "Down Arrow",
];

/** Capitalised inside sentence case too. */
export const PROPER_NOUNS: readonly string[] = [
  "Kinetic",
  "English",
  "Asian",
  "Kate",
  "VS Code",
  "TikTok",
  "Reels",
  "Shorts",
  "YouTube",
  "Instagram",
  "Live Checks",
  "Output",
  "Preview",
  "Timeline",
  "Inspector",
  "Settings",
  // the built-in layout presets' names (Layout menu)
  "Compact",
  "Windows",
  "Linux",
  // the Mac's folder for apps
  "Applications folder",
  "JSON",
  "MP4",
  "ID",
];

/**
 * US and UK spellings of the same word, as patterns (docs/guide/copy.md, Spelling). The built-in
 * `en` strings are US English: the lint flags the UK pattern, and the en-GB guard
 * (`apps/desktop/test/unit/en-gb.test.ts`) asks for a `locales/en-GB.json` entry for every `en`
 * text the US pattern matches. Extend the list here, never in a test.
 */
export interface SpellingPair {
  us: RegExp;
  uk: RegExp;
  /** The US word, for the message. */
  word: string;
}

/** Verb stems spelled -ize in US English and -ise in UK English ("organi" for organize). */
const IZE_STEMS = [
  "organi",
  "maximi",
  "minimi",
  "customi",
  "initiali",
  "normali",
  "synchroni",
  "optimi",
  "recogni",
  "reali",
  "finali",
  "seriali",
  "visuali",
  "summari",
  "utili",
  "prioriti",
  "categori",
  "stabili",
  "locali",
  "personali",
  "authori",
  "capitali",
  "emphasi",
];

const pair = (us: string, uk: string, word: string): SpellingPair => ({
  us: new RegExp(`\\b(?:${us})\\b`, "i"),
  uk: new RegExp(`\\b(?:${uk})\\b`, "i"),
  word,
});

export const US_SPELLINGS: readonly SpellingPair[] = [
  pair("colors?|colored|coloring|colorless", "colours?|coloured|colouring|colourless", "color"),
  pair("centers?|centered|centering", "centres?|centred|centring", "center"),
  pair("behaviors?|behavioral", "behaviours?|behavioural", "behavior"),
  pair("grays?|grayed|graying|grayscale", "greys?|greyed|greying|greyscale", "gray"),
  pair("favors?|favored|favorite|favorites", "favours?|favoured|favourite|favourites", "favor"),
  pair("neighbors?|neighboring", "neighbours?|neighbouring", "neighbor"),
  pair("honors?|honored", "honours?|honoured", "honor"),
  pair("canceled|canceling", "cancelled|cancelling", "canceled"),
  pair("labeled|labeling", "labelled|labelling", "labeled"),
  pair("modeled|modeling", "modelled|modelling", "modeled"),
  pair("traveled|traveling", "travelled|travelling", "traveled"),
  pair("analyze[sd]?|analyzing", "analyse[sd]?|analysing", "analyze"),
  pair("catalogs?", "catalogues?", "catalog"),
  pair("aging", "ageing", "aging"),
  // "artefact" in UK English
  pair("artifacts?", "artefacts?", "artifact"),
  ...IZE_STEMS.map((stem) =>
    pair(
      `${stem}z(?:e|es|ed|ing|ation|ations)`,
      `${stem}s(?:e|es|ed|ing|ation|ations)`,
      `${stem}ze`,
    ),
  ),
];

/**
 * UK spellings the lint lets pass, lower case (a name or a quoted word that must stay as is). Empty
 * today; each entry needs a comment saying why.
 */
export const UK_SPELLING_ALLOWED: readonly string[] = [];

/** Buttons that stand alone, with no verb after them: "Done" (closes what is finished), "Later"
    (leaves a suggested action to the user). Each only alone. */
export const STANDALONE_BUTTONS: readonly string[] = ["Done", "Later"];

/** Whole button texts allowed as they are: "New" is a verb only in this one, where a verb-first
    list entry ("New") would let any "New <thing>" button through. */
export const EXACT_BUTTONS: readonly string[] = ["New Project…"];

/** Busy words: a button's text while its own action runs. Each only alone; a new one is added
    here, by name. */
export const BUSY_WORDS: readonly string[] = ["Saving…", "Importing…", "Resetting…"];

/** A button's first word. A word of STANDALONE_BUTTONS or BUSY_WORDS is allowed only alone. */
export const BUTTON_VERBS: readonly string[] = [
  "Open",
  "Close",
  "Save",
  "Copy",
  "Reset",
  "Show",
  "Hide",
  "Mute",
  "Solo",
  "Lock",
  "Choose",
  "Export",
  "Import",
  "Measure",
  "Undo",
  "Redo",
  // the question an undo asks when it takes back every write since a change (history.rewind.*)
  "Rewind",
  "Try",
  "Reload",
  "Reopen",
  "Restart",
  "Quit",
  "Replace",
  "Remove",
  "Keep",
  "Add",
  "Create",
  "Move",
  "Rename",
  "Delete",
  "Render",
  "Play",
  "Pause",
  "Stop",
  "Clear",
  "Report",
  "Restore",
  "Use",
  "Apply",
  "Locate",
  "Go",
  "Cancel",
  // a newer release's file (#27)
  "Download",
  "View",
  "Dismiss",
  "Pin",
  "Unpin",
  // a Live Checks result for one clip (#15)
  "Mute",
  "Unmute",
  // "Don't Ask Again", "Don't Save" (copy.md)
  "Don't",
  // an agent's draft the user reviews (#401)
  "Accept",
  "Discard",
  "Mark",
];

/** Words a button never is, whatever follows. */
const NEVER_BUTTONS = ["OK", "Yes", "Submit"];

/**
 * Slots whose text may end in one "…" (a command that needs more input). Not titles: a dialog's
 * title is the command without the ellipsis (copy.md, Ellipsis).
 */
const ELLIPSIS_SLOTS: readonly Slot[] = ["menu", "button"];
/** Fragments and names: no final period. */
const NO_PERIOD_SLOTS: readonly Slot[] = [
  "toast",
  "status",
  "console",
  "menu",
  "button",
  "label",
  "title",
  "aria",
  "emptyTitle",
];
const PERIOD_SLOTS: readonly Slot[] = ["errorWhat", "errorFix"];
/** Slots of one sentence at most. */
const ONE_SENTENCE_SLOTS: readonly Slot[] = ["tooltip"];
/**
 * A sentence end: "." or "?" before a capital or the end of the text (not "project.json", and not
 * the abbreviations "e.g." and "i.e.").
 */
const SENTENCE_END = /(?<!\b(?:[eE]\.g|[iI]\.e))[.?](?=\s+\p{Lu}|\s*$)/gu;
/** "e.g." and "i.e.": they end in a period but end no sentence. */
const ABBREVIATION = /(?:^|[^\p{L}])(?:e\.g|i\.e)\.$/iu;
const KEY = `(?:${[...KEY_NAMES]
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|")})`;
/** A shortcut: key names joined to a key with "+" ("Ctrl+K", "Shift+ArrowLeft"). */
const SHORTCUT = new RegExp(`(?<![\\p{L}\\p{N}])(?:${KEY}\\+)+[^\\s.,;:?)]+`, "gu");
/** Other places where a key name is a key: see KEY_NAMES. Each match has its key names masked. */
const KEY_VERB = "(?:press|hold(?:\\s+down)?|release|tap|hit|use|with)";
/** A key in a list after a verb: a key name or a letter key ("Press J, K or L"). */
const KEY_ITEM = `(?:${KEY}|[A-Z](?![\\p{L}\\p{N}]))`;
const KEY_LIST = (item: string): string =>
  `${item}(?:(?:,\\s*|\\s+(?:or|and|then)\\s+)${item})*(?![\\p{L}\\p{N}])`;
const KEY_CONTEXTS: RegExp[] = [
  new RegExp(`\\b${KEY_VERB}\\s+(?:the\\s+)?${KEY_LIST(KEY_ITEM)}`, "giu"),
  new RegExp(`\\bkeys(?:,\\s*|\\s+(?:or|and)\\s+)${KEY_LIST(KEY)}`, "giu"),
  new RegExp(`(?<![\\p{L}\\p{N}])${KEY}(?=\\s+(?:keys?|held)\\b|:)`, "gu"),
];
/** A letter key masked with the key names: a single capital letter in a key list. */
const KEY_WORD = new RegExp(`${KEY}|(?<![\\p{L}\\p{N}])[A-Z](?![\\p{L}\\p{N}])`, "gu");

/** Key names in a key context replaced by `{}` (no case to check). */
function maskKeys(text: string): string {
  let out = text.replace(SHORTCUT, "{}");
  for (const re of KEY_CONTEXTS) out = out.replace(re, (m) => m.replace(KEY_WORD, "{}"));
  return out;
}
/**
 * A straight-quoted name: one placeholder or plain words between straight quotes. Not a command
 * line's argument such as "{file}:{line}".
 */
const QUOTED_NAME = /"(?:\{[\p{L}_][\p{L}\p{N}_]*\}|[\p{L}\p{N}][\p{L}\p{N} '’-]*)"/u;
/**
 * A command line, whose quotes are code: a long flag anywhere ("--goto"), or a command and a short
 * flag or a +line argument at the start or after a colon ("For example: kate -l", "Run: nvim
 * +{line}"). A lone "-x" in a sentence is not one.
 */
const COMMAND_LINE =
  /(?:^|\s)--\p{L}|(?:^|:\s*)[a-z][\w.-]*\s+(?:-\p{L}(?![\p{L}\p{N}-])|\+[\p{N}{])/u;

/** A text placeholder, `{name}`. */
const TEXT_PLACEHOLDER = /\{\s*[\p{L}_][\p{L}\p{N}_]*\s*\}/gu;

/** Whether a text has a letter outside its `{name}` placeholders. */
function hasWords(text: string): boolean {
  return LETTER.test(text.replace(TEXT_PLACEHOLDER, ""));
}

/** Whether a text is one `{name}` and nothing but spaces and punctuation around it. */
function isLonePlaceholder(text: string): boolean {
  const found = text.match(TEXT_PLACEHOLDER) ?? [];
  return found.length === 1 && !/[\p{L}\p{N}{}]/u.test(text.replace(TEXT_PLACEHOLDER, ""));
}

export type LintOptOuts = Record<string, { rule: Rule; reason: string }>;

/**
 * Keys allowed to break one rule, each with its reason. Like the look guards' opt-outs, a stale
 * entry (no such key, or the rule no longer fires) fails, so the list only shrinks.
 */
export const LINT_OPT_OUTS: LintOptOuts = {
  "code.view.lineRangeTo": {
    rule: "case",
    reason:
      "One word in the middle of a sentence CodeMirror joins for screen readers (Folded lines 4 to 12.); a capital would be wrong there.",
  },
  "settings.undo.notUndone.then": {
    rule: "no-words",
    reason:
      "Only joins two of the Settings footer's reviewed 'not undone' or 'not redone' parts into one line when different actors changed the settings it left (owner, 2026-12-07: name each); a language can change the mark.",
  },
  "app.error.toast": {
    rule: "no-words",
    reason:
      "Only joins two reviewed sentences from this file (what failed, what to do) into one toast; translators can still reorder them.",
  },
  "kit.iconButton.named": {
    rule: "no-words",
    reason:
      "Only joins a control's reviewed name and the value it shows (Safe Zones: Reels); a language can change the colon or the order.",
  },
  "kit.colorField.alphaUnit": {
    rule: "no-words",
    reason: "A unit symbol (%), like the px and em after the Inspector's other number fields.",
  },
  "inspector.field.finding": {
    rule: "no-words",
    reason:
      "Only joins a finding's reviewed severity word and its message, as checks.row.name does; a language can change the colon or the order.",
  },
  "inspector.unit.deg": {
    rule: "no-words",
    reason: "A unit symbol (°) after an Inspector number, like kit.colorField.alphaUnit.",
  },
  "inspector.unit.percent": {
    rule: "no-words",
    reason: "A unit symbol (%) after an Inspector number, like kit.colorField.alphaUnit.",
  },
  "inspector.unit.times": {
    rule: "no-words",
    reason: "A unit symbol (×) after an Inspector number, like kit.colorField.alphaUnit.",
  },
  "checks.row.name": {
    rule: "no-words",
    reason:
      "Only joins a check's reviewed severity word and its message (Error: Unknown component); a language can change the colon or the order.",
  },
  "checks.row.nameWhere": {
    rule: "no-words",
    reason:
      "Only joins a check's severity word, its message and its place in a file; a language can change the punctuation or the order.",
  },
  "kit.tooltip.shortcut": {
    rule: "no-words",
    reason:
      "Only joins a command's reviewed name and its shortcut (Play Reverse (J)); a language can change the brackets.",
  },
  "kit.inlineNumber.valueText": {
    rule: "no-words",
    reason:
      "Only joins a number field's value and its reviewed unit (12.5 px) for a screen reader; a language can change the space or the order.",
  },
  "values.editing": {
    rule: "case",
    reason:
      "A name then its state, as a screen reader says it (Go to Frame, editing): the state word stays lower case. The design's announcement, the same in the home field and the palette's ask stage.",
  },
  "preview.frame.range": {
    rule: "case",
    reason:
      "The tail of a value just typed (120 … of 449): it reads on from the number, so it starts lower case.",
  },
};

export interface LintOptions {
  /** Opt-outs to apply; default LINT_OPT_OUTS. */
  optOuts?: LintOptOuts;
  /** Names a sentence may quote with their capitals; default every label and title in `en`. */
  names?: readonly string[];
  /** UK spellings to let pass, lower case; default `UK_SPELLING_ALLOWED`. */
  spellingAllowed?: readonly string[];
}

/** The label and title texts of a strings table: names a sentence may quote ("Check Editor Command"). */
export function namesOf(base: Record<string, StringEntry>): string[] {
  return Object.values(base)
    .filter((e) => e.slot === "label" || e.slot === "title")
    .map((e) => e.text);
}

const LETTER = /\p{L}/u;
const UPPER = /^\p{Lu}/u;
/**
 * A placeholder `{…}`, a quoted name (`“…”`, or `"…"`, which the quotes rule reports), or a run
 * of anything else up to a space.
 */
const TOKEN = /\{[^{}]*\}|“[^”]*”|"[^"]*"|[^\s{“"]+/gu;
/** A file name such as project.json: shown verbatim, so its case is never checked. */
const FILE_NAME = /\p{L}\.\p{L}/u;

const isSpan = (tok: string): boolean => /^[{“"]/.test(tok);
const isWord = (tok: string): boolean => isSpan(tok) || /[\p{L}\p{N}]/u.test(tok);
/** Whether case rules look at this word: not a placeholder, quote, number or file name. */
const hasCase = (tok: string): boolean => !isSpan(tok) && !FILE_NAME.test(tok) && LETTER.test(tok);

function setFirstLetter(tok: string, upper: boolean): string {
  const i = tok.search(LETTER);
  if (i < 0) return tok;
  const c = tok.charAt(i);
  return tok.slice(0, i) + (upper ? c.toUpperCase() : c.toLowerCase()) + tok.slice(i + 1);
}

/**
 * The guide's Title Case for shown text: every word's first letter capitalised except
 * SMALL_WORDS that are neither first nor last, and UNITS, which are always lower case.
 * Placeholders, quoted names, numbers and file names stay as they are; so do the other letters of
 * each word ("MP4", "Don't").
 */
export function titleCase(text: string): string {
  const words = (text.match(TOKEN) ?? []).filter(isWord);
  let i = -1;
  return text.replace(TOKEN, (tok) => {
    if (!isWord(tok)) return tok;
    i += 1;
    if (!hasCase(tok)) return tok;
    const letters = tok.replace(/[^\p{L}'’]/gu, "");
    const core = letters.toLowerCase();
    if (UNITS.includes(core)) {
      const allCaps = letters.length > 1 && letters === letters.toUpperCase();
      return allCaps && !UNITS_IN_CAPS.includes(core) ? tok : tok.toLowerCase();
    }
    const middle = i > 0 && i < words.length - 1;
    return setFirstLetter(tok, !(middle && SMALL_WORDS.includes(core)));
  });
}

/** Words of shown text that break sentence case. `names` are quoted with their capitals. */
function sentenceCaseErrors(text: string, names: readonly string[]): string[] {
  let masked = maskKeys(text);
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    masked = masked.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"),
      "{}",
    );
  }
  const bad: string[] = [];
  let first = true;
  let sentenceStart = true;
  for (const tok of masked.match(TOKEN) ?? []) {
    if (isWord(tok) && hasCase(tok)) {
      const upper = UPPER.test(tok.slice(tok.search(LETTER)));
      const letters = tok.replace(/[^\p{L}]/gu, "");
      // an acronym (PDF, GIF) keeps its capitals; a unit in capitals (FPS) does not
      const acronym =
        letters.length > 1 &&
        letters === letters.toUpperCase() &&
        !UNITS_IN_CAPS.includes(letters.toLowerCase()) &&
        (ACRONYMS.includes(letters) || looksLikeAcronym(letters));
      if (first && !upper) bad.push(`"${tok}" should start with a capital`);
      if (!first && !sentenceStart && upper && !acronym) bad.push(`"${tok}" should be lower case`);
    }
    if (isWord(tok)) first = false;
    if (isWord(tok) || /[.?]$/.test(tok))
      sentenceStart = /[.?]$/.test(tok) && !ABBREVIATION.test(tok);
  }
  return bad;
}

/** Sample numbers for plurals and numbers: English plural categories and common counts. */
const SAMPLES = [0, 1, 2, 3, 5, 11, 21, 100, 1000];
const MARK = "";

/** The most number combinations shownVariants tries (3 plurals side by side fit). */
const MAX_COMBINATIONS = 1000;

/**
 * The texts a user can see for a message. Each number or plural placeholder takes every sample
 * number, in every combination with the others (so one plural's `one` branch meets another's
 * `other`), up to MAX_COMBINATIONS; past that, all take the same sample. Text placeholders are
 * shown as `{name}`. Uses the formatter, so plural branches are read as it reads them.
 */
function shownVariants(text: string, placeholders: string[]): string[] {
  const samples = [...SAMPLES];
  for (const m of text.matchAll(/=(\d+)\s*\{/g)) samples.push(Number(m[1]));
  const tryFormat = (values: Record<string, string | number>): string | null => {
    try {
      return formatMessage(text, values, "en");
    } catch {
      return null;
    }
  };
  const withAll = (n: number): Record<string, string | number> =>
    Object.fromEntries(placeholders.map((p) => [p, n]));
  const textNames = placeholders.filter((p) =>
    samples.some((n) => tryFormat({ ...withAll(n), [p]: MARK })?.includes(MARK)),
  );
  const numberNames = placeholders.filter((p) => !textNames.includes(p));
  const shown: Record<string, string | number> = Object.fromEntries(
    textNames.map((p) => [p, `{${p}}`]),
  );
  let combos: Record<string, number>[] = samples.map((n) =>
    Object.fromEntries(numberNames.map((p) => [p, n])),
  );
  if (samples.length ** numberNames.length <= MAX_COMBINATIONS) {
    combos = [{}];
    for (const p of numberNames)
      combos = combos.flatMap((c) => samples.map((n) => ({ ...c, [p]: n })));
  }
  const out = new Set<string>();
  for (const c of combos) {
    const variant = tryFormat({ ...c, ...shown });
    if (variant !== null) out.add(variant);
  }
  return [...out];
}

/** Every rule of the guide on one entry, before opt-outs. */
function rawFindings(
  key: string,
  entry: StringEntry,
  names: readonly string[],
  spellingAllowed: readonly string[] = UK_SPELLING_ALLOWED,
): LintFinding[] {
  const out: LintFinding[] = [];
  const add = (rule: Rule, message: string): void => {
    if (!out.some((f) => f.rule === rule && f.message === message))
      out.push({ key, rule, message });
  };
  const { text, slot, note } = entry;

  if (text.trim() === "") {
    add("empty", "no text: every entry shows something");
    if (note.trim() === "")
      add("note", "needs a translator note: where it appears, what each placeholder holds");
    return out;
  }

  if (note.trim() === "")
    add("note", "needs a translator note: where it appears, what each placeholder holds");
  for (const field of [text, note])
    for (const { uk, word } of US_SPELLINGS) {
      const hit = field.match(new RegExp(uk.source, "gi"));
      for (const found of hit ?? [])
        if (!spellingAllowed.includes(found.toLowerCase()))
          add(
            "spelling",
            `"${found}": the built-in English is US spelling ("${word}" family); UK goes in the en-GB language file`,
          );
    }
  for (const b of BANNED)
    if (b.pattern.test(text)) add("banned", `banned (${b.pattern}): ${b.why}`);
  for (const a of [...AVOID, ...(SLOT_AVOID[slot] ?? [])])
    if (a.pattern.test(text)) add("avoid", `avoid (${a.pattern}): ${a.why}`);
  for (const v of VAGUE)
    if ((v.slots === undefined || v.slots.includes(slot)) && v.pattern.test(text))
      add("vague", `vague (${v.pattern}): ${v.why}`);
  for (const term of TERMS)
    if (term.pattern.test(text))
      add("terms", `one term per thing (${term.pattern}): use ${term.use}`);
  if (OTHER_APOSTROPHES.test(text))
    add("apostrophe", `one apostrophe character: use ${APOSTROPHE} (straight)`);
  if (slot === "confirm" && unnamedStandIn(text))
    add("confirm-names", "a question names its object (a placeholder), not a pronoun");
  if (slot !== "console" && QUOTED_NAME.test(text) && !COMMAND_LINE.test(text))
    add("quotes", "straight quotes: quote a name with “ and ”");

  if (text.includes("...")) add("ellipsis", 'three dots: use one "…" character');
  if (text.includes("…")) {
    if (!ELLIPSIS_SLOTS.includes(slot))
      add("ellipsis", `"…" is only for menu items and buttons that need more input, not ${slot}`);
    else if (text.indexOf("…") !== text.length - 1) add("ellipsis", '"…" goes only at the end');
  }

  const end = text.trimEnd();
  if (NO_PERIOD_SLOTS.includes(slot) && end.endsWith(".") && !end.endsWith("..."))
    add("period", `${slot} text is a fragment or a name: no final period`);
  if (slot === "confirm" && !end.endsWith("?"))
    add("period", "a confirmation asks: it ends with ?");
  if (ONE_SENTENCE_SLOTS.includes(slot) && (text.match(SENTENCE_END) ?? []).length > 1)
    add("sentences", `${slot} text is one sentence at most`);
  if (PERIOD_SLOTS.includes(slot) && !end.endsWith("."))
    add("period", `an error is two short sentences: ${slot} text ends with a period`);

  if (slot === "button") {
    const words = text.trim().split(/\s+/);
    const firstWord = (words[0] ?? "").replace(/[.…,:;?]+$/, "");
    if (EXACT_BUTTONS.includes(text.trim())) {
      // allowed as written
    } else if (NEVER_BUTTONS.includes(firstWord))
      add("button-verb", `never "${firstWord}": name the action (verb + object)`);
    else if (STANDALONE_BUTTONS.includes(firstWord)) {
      if (words.length > 1) add("button-verb", `"${firstWord}" stands alone`);
    } else if (BUSY_WORDS.includes(words[0] ?? "")) {
      if (words.length > 1) add("button-verb", `a busy word ("${words[0]}") stands alone`);
    } else if (!BUTTON_VERBS.includes(firstWord))
      add("button-verb", `"${firstWord}" is not a button verb (BUTTON_VERBS)`);
  }

  let placeholders: string[];
  try {
    placeholders = checkMessage(text).placeholders;
  } catch (e) {
    add("placeholders", `doesn't parse: ${e instanceof Error ? e.message : String(e)}`);
    return out;
  }

  const caps = SLOT_CAPS[slot];
  const range = WORD_RANGE[slot];
  for (const shown of shownVariants(text, placeholders)) {
    // only placeholders, numbers, spaces and punctuation: nothing here for the lint to read, and
    // nothing a translator can word ("{msg}" would show any text unreviewed)
    if (!hasWords(shown))
      add("no-words", "no words of its own: an entry is more than placeholders and punctuation");
    const length = [...shown].length;
    if (length > caps)
      add("length", `"${shown}" has ${length} characters; ${slot} text has at most ${caps}`);
    const words = (shown.match(TOKEN) ?? []).filter(isWord).length;
    if (range && (words < range[0] || words > range[1]))
      add("words", `"${shown}" has ${words} words; ${slot} text has ${range[0]} to ${range[1]}`);
    if (TITLE_SLOTS.includes(slot)) {
      const want = titleCase(shown);
      if (want !== shown) add("case", `${slot} text is Title Case: "${want}"`);
    } else {
      const bad = sentenceCaseErrors(shown, [...PROPER_NOUNS, ...names]);
      if (bad.length > 0) add("case", `${slot} text is sentence case: ${bad.join("; ")}`);
    }
  }
  return out;
}

let enNames: string[] | undefined;

/** The copy lint's findings for one entry, after opt-outs. */
export function lintEntry(
  key: string,
  entry: StringEntry,
  options: LintOptions = {},
): LintFinding[] {
  const optOuts = options.optOuts ?? LINT_OPT_OUTS;
  enNames ??= namesOf(en);
  const names = options.names ?? enNames;
  const skip = Object.hasOwn(optOuts, key) ? optOuts[key]?.rule : undefined;
  return rawFindings(key, entry, names, options.spellingAllowed).filter((f) => f.rule !== skip);
}

/** Opt-outs without a reason, for a key that doesn't exist, or for a rule that no longer fires. */
export function lintOptOuts(
  base: Record<string, StringEntry>,
  optOuts: LintOptOuts = LINT_OPT_OUTS,
): LintFinding[] {
  const names = namesOf(base);
  const out: LintFinding[] = [];
  for (const [key, { rule, reason }] of Object.entries(optOuts)) {
    if (reason.trim() === "") out.push({ key, rule, message: "opt-out without a reason" });
    const entry = Object.hasOwn(base, key) ? base[key] : undefined;
    if (entry === undefined) out.push({ key, rule, message: "stale opt-out: no such key" });
    else if (!rawFindings(key, entry, names).some((f) => f.rule === rule))
      out.push({ key, rule, message: `stale opt-out: "${rule}" no longer fires` });
  }
  return out;
}

/** Whether a placeholder takes text or a number: a number and a plural both take a number. */
const VALUE_CLASS: Record<PlaceholderKind, "text" | "number"> = {
  arg: "text",
  number: "number",
  plural: "number",
};

/** The plural forms a language uses for the counts 0 to 1000 (`Intl.PluralRules`). */
function countForms(code: string): Set<string> | null {
  try {
    const rules = new Intl.PluralRules(code);
    const forms = new Set<string>();
    for (let n = 0; n <= 1000; n++) forms.add(rules.select(n));
    return forms;
  } catch {
    return null;
  }
}

/**
 * A language file against English: every key must exist in English; its text must not be empty;
 * it must use exactly English's placeholder names, each taking what English gives it (a plain
 * value stays plain: English may pass it a name; a number and a plural both take a number); and
 * a plural that has any form besides `other` must have every form the language uses for counts
 * from 0 to 1000 (Polish: one, few, many). A plural with only `other` says the same for every
 * count, on purpose. Case, ellipsis and the English word rules are English-only and not run here.
 */
export function lintLocale(
  code: string,
  table: Record<string, string>,
  base: Record<string, StringEntry>,
): LintFinding[] {
  const out: LintFinding[] = [];
  const parsed = (text: string) => {
    try {
      return checkMessage(text);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  /** name -> what it takes, as "text" / "number" joined: "n:number", "track:text". */
  const signature = (kinds: Record<string, PlaceholderKind[]>) =>
    Object.keys(kinds)
      .sort()
      .map((name) => {
        const classes = new Set((kinds[name] ?? []).map((k) => VALUE_CLASS[k]));
        return `{${name}}${classes.has("text") ? "" : " as a number"}`;
      });
  const forms = countForms(code);
  for (const [key, text] of Object.entries(table)) {
    const entry = Object.hasOwn(base, key) ? base[key] : undefined;
    if (entry === undefined) {
      out.push({ key, rule: "unknown-key", message: `${code}: no English entry has this key` });
      continue;
    }
    if (typeof text !== "string" || text.trim() === "") {
      out.push({ key, rule: "empty", message: `${code}: the translation is empty` });
      continue;
    }
    const local = parsed(text);
    if (typeof local === "string") {
      out.push({ key, rule: "placeholders", message: `${code}: doesn't parse: ${local}` });
      continue;
    }
    const english = parsed(entry.text);
    const want = signature(typeof english === "string" ? {} : english.kinds);
    const got = signature(local.kinds);
    if (got.join(", ") !== want.join(", "))
      out.push({
        key,
        rule: "placeholders",
        message: `${code}: placeholders ${got.join(", ") || "(none)"} differ from English ${want.join(", ") || "(none)"}`,
      });
    // a translation can't be one bare placeholder when English has words ("{msg}" would pass any
    // text through unreviewed); a reorder such as "{second}、{first}。" is a real translation
    if (isLonePlaceholder(text) && hasWords(entry.text))
      out.push({
        key,
        rule: "no-words",
        message: `${code}: only a placeholder, where English has words`,
      });
    if (!forms) continue;
    for (const p of local.plurals) {
      const has = new Set(p.selectors.filter((sel) => !sel.startsWith("=")));
      if (has.size === 1 && has.has("other")) continue;
      const missing = [...forms].filter((f) => !has.has(f));
      if (missing.length > 0)
        out.push({
          key,
          rule: "plural-forms",
          message: `${code}: the plural {${p.name}} has no ${missing.join(", ")} form`,
        });
    }
  }
  return out;
}
