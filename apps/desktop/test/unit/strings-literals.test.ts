// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures are source text that holds template literals
/**
 * The literal-text guard (#21, docs/guide/strings.md): UI code shows no words of its own. Every
 * string comes from the strings file through `t`, so it can be linted and translated.
 *
 * It reads every UI source (`uiSources`, look-scan.ts) and reports:
 *  - text between JSX tags and literals that are JSX children (`jsxTexts`);
 *  - literals given as shown text (`textLiterals`): the TEXT_PROPS attributes (`title`,
 *    `aria-label`, `aria-valuetext`, `placeholder`, `label`, `heading`, `children`, `text`,
 *    `valueText`…), the object keys (the same, plus `description`, `message`, `what`, `fix`, `disabledReason`), the
 *    first argument of TEXT_CALLS (`toast(`, `notice(`, `confirm(`, `alert(`, `fail(`, `notify(`,
 *    `setError(`), `textContent`/`innerText`/`document.title` assignments and `parts.push(…)`.
 *    A key-shaped literal is a key only as an object key's value (a registry entry); anywhere else
 *    it would show the raw key, so it is a finding;
 *  - CSS `content` with words (`cssTexts`);
 *  - a computed key: `t(key)`, `` t(`a.${b}`) `` (`keyCalls`);
 *  - code that builds or re-cases text (`textBuilders`): `.join(" · ")`, `plural(`/`count(`, a
 *    choice on 1, words glued with " · ", `toUpperCase`/`toLowerCase`, `textTransform`, and
 *    `text-transform` in CSS.
 * Known limits: text in a plain constant or a function's return value passed on by name
 * (`const MSG = "Saved"`), text in a type, an array of words as a child
 * (`{["Save", " ", "file"]}`), a thrown `Error` message shown to the user, text built in a
 * variable, and `index.html` (outside `uiSources`). A command's `category` is no text: an id of
 * the `CommandCategory` union, whose menu and group names are keys (`menuName`, `groupName` in
 * commands/registry.ts).
 *
 * Every file is held to zero findings; a finding that is not shown text is an OPT_OUTS entry with
 * its reason.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  cssTexts,
  finding,
  hasText,
  jsxTexts,
  KEY_SHAPE,
  keyCalls,
  type OptOut,
  rel,
  textBuilders,
  textLiterals,
  UI_DIR,
  uiSources,
} from "./look-scan.js";

/** Files the guard skips, each with its reason. */
const EXEMPT_FILES: Record<string, string> = {
  "editing/api-batch.ts":
    "a Refusal's English for the extension that called applyOperations (ax.md), never shown to the user",
  "look/KitShowcase.tsx":
    "demo text for the kit snapshots, dev only: sample words that show the kit, not app copy",
};

const CLASS_LIST = "joins class names, not words";
const KEY_MATCH = "compares key names case-blind for a shortcut, not words";
const SEARCH = "case-blind matching for the palette search, not words";
const OUTPUT = "an Output log line, English by design (owner decision 3)";
/** Joins of words a caller gave (a menu item's hint and badge label): those words are the finding. */
const CALLER_WORDS =
  "joins words the caller gave (a hint, a badge's label); never words of its own";
/** A dock layout's shape as a string, to compare two layouts or key a list: never shown. */
const TREE_SIGNATURE = "a layout's shape signature, to compare layouts or key a list, never shown";
const REPORT =
  "lines of the crash report's log and Output, shown and copied as is, English by design";
/**
 * Findings that are not shown text: `"<path>: <source line>": "<reason>"` (or `{ reason, count }`
 * for several identical lines). A stale entry fails, so each goes when its line does.
 */
/** A thrown Error for an extension's author (English, like every registration error). */
const EXTENSION_ERROR =
  "an Error thrown to an extension's author about its own mistake (English, like every registration error; it reaches the screen only inside the 'didn't start' toast, which the sweep takes)";
/** An extension module's `title` (kineticApi 0.x takes plain text there: it is read before the
    module has an `api` to translate with). */
const EXTENSION_NAME =
  "an extension module's own name (ExtensionModule.title, plain text in kineticApi 0.x, read before it has an api.t); shown only in the 'didn't start' toast, quoted as the module's name";
const OPT_OUTS: Record<string, OptOut> = {
  'code/view/markers.ts: new DiagnosticLineNumber(line, messages.join("\\n")).range(doc.line(line).from),':
    CALLER_WORDS,
  'code-editor/window.ts: throw new Error(`typing in the Code Editor not saved: ${files.join(", ")}`);':
    "the ending step's failure: English for the diagnostics log, never shown (the ending's windows are hidden); it names the files whose typing a refused save held, as Output does",
  'look/kit/TimelineClip.tsx: const d = cols > 0 ? `M${[...tops, ...bottoms].join("L")}Z` : "";':
    "a waveform's SVG path data, never shown",
  'extension-api/host.ts: findings.map((f) => `${f.key}: ${f.rule}: ${f.message}`).join("\\n");':
    EXTENSION_ERROR,
  'extension-api/host.ts: throw new Error(`${what} must be one of ${list.join(", ")}`);':
    EXTENSION_ERROR,
  "extension-api/host.ts: if (!english) return t(key as StringKey, vals) as string as ApiText;":
    "an extension's own key, known only at run time (api.t checks its owner prefix); Kinetic's strings hold the in-tree extensions' keys",
  "history.ts: message: say`No project is open, so nothing was changed`,":
    "a Refusal's message: English for the extension or agent that asked (ax.md), never shown to the user",
  "history.ts: message: refused.reason ?? `The change wasn't saved (${refused.problem.key})`,":
    "a Refusal's message: English for the extension or agent that asked (ax.md); the user sees main's problem as its own toast",
  "prop-words.ts: return Object.hasOwn(en, key) ? (t(key as StringKey) as string) : english;":
    "a built-in's words key, built only by shared/strings/engine-words.ts (the generator's builder too), read only when Kinetic has it",
  "history-names.ts: Object.hasOwn(en, key) ? t(key as StringKey) : undefined;":
    "a history entry's label key, read only when Kinetic's strings have it (an extension's key goes through NameSource.keyText)",
  "smoke-texts.ts: out[key] = t(key as StringKey);":
    "the release smoke check names the keys at run time and reads their shown text; not shown to anyone",
  'look/kit/Menu.tsx: .join(" ");': CLASS_LIST,
  "look/kit/Menu.tsx: const q = query.trim().toLowerCase();":
    "a filter's typed text folded for a case-blind match, never shown",
  "look/kit/Menu.tsx: return String(e.label).toLowerCase().includes(q) ? [e] : [];":
    "an item's label folded for a case-blind match, never shown",
  "prop-words.ts: .map((w) => w[0]?.toUpperCase() + w.slice(1))":
    "a prop's own code name (the user's text) in Title Case, shown only when it has no title",
  'prop-words.ts: .join(" ");': "the words of a prop's own code name joined again (keyTitle)",
  'layout/Overlay.tsx: const cx = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");':
    CLASS_LIST,
  'look/kit/MoreButton.tsx: const cls = ["k-morebtn", empty && "k-morebtn--empty", className].filter(Boolean).join(" ");':
    CLASS_LIST,
  'look/kit/Menu.tsx: aria-description={words.length > 0 ? words.join(" ") : undefined}':
    CALLER_WORDS,
  'look/kit/Menu.tsx: aria-keyshortcuts={keys.size ? [...keys].join(" ") : undefined}':
    "joins DOM key names with spaces for aria-keyshortcuts",
  'look/kit/Menu.tsx: title={shownTip((cut ? [item.label, ...words] : words).join("\\n"))}':
    CALLER_WORDS,
  'layout/dock-tree.ts: n.t === "leaf" ? `[${n.tabs.join(",")}]` : `${n.dir}(${n.kids.map(shape).join("|")})`;':
    { reason: TREE_SIGNATURE, count: 2 },
  'layout/seams.ts: ? `${n.id}[${n.tabs.join(",")}]`': TREE_SIGNATURE,
  'layout/seams.ts: : `${n.dir}(${n.kids.map(sigOf).join("|")};${n.sizes.join(",")})`;': {
    reason: TREE_SIGNATURE,
    count: 2,
  },
  'layout/targets.ts: const key = `${sh}|${[...groups].sort().join(",")}`;': TREE_SIGNATURE,
  'look/kit/Button.tsx: .join(" ");': CLASS_LIST,
  'look/kit/FoldHeader.tsx: className={["k-fold", level === 2 && "k-fold--sub", className].filter(Boolean).join(" ")}':
    CLASS_LIST,
  'panels/inspector/inspector-model.ts: text: "string",':
    "maps the prop kind text to its control's name, an id, never shown",
  'look/kit/HeaderRow.tsx: <div className={["k-headrow", bar && "k-headrow--bar", className].filter(Boolean).join(" ")}>':
    CLASS_LIST,
  'look/kit/IconButton.tsx: .join(" ");': CLASS_LIST,
  'look/kit/EmptyState.tsx: .join(" ");': CLASS_LIST,
  'look/kit/Notice.tsx: .join(" ");': CLASS_LIST,
  'look/kit/Viewport.tsx: .join(" ");': CLASS_LIST,
  'look/kit/Dialog.tsx: .join(" ")}': CLASS_LIST,
  'look/icons.tsx: const cls = ["k-icon", size !== "md" && `k-icon--${size}`].filter(Boolean).join(" ");':
    CLASS_LIST,
  'look/kit/RowButton.tsx: const cls = ["k-rowbtn", className].filter(Boolean).join(" ");':
    CLASS_LIST,
  'look/kit/Kbd.tsx: className={["k-kbd", cap && "k-kbd--cap", className].filter(Boolean).join(" ")}':
    CLASS_LIST,
  'look/kit/MenuRow.tsx: .join(" ")}': { reason: CLASS_LIST, count: 2 },
  'look/kit/MenuRow.tsx: return [cut ? title : "", tip ?? ""].filter(Boolean).join("\\n");':
    CALLER_WORDS,
  'palette/row.ts: return lines.length ? shownTip(lines.join("\\n")) : undefined;':
    "joins a palette row's tooltip lines, each a strings-file key's words; never words of its own",
  'layout/api.ts: .map((b) => `${[b.x, b.y, b.w, b.h].map(Math.round).join(",")}:${b.panels.join(",")}`)':
    { reason: "a layout signature to compare two layouts, never shown", count: 2 },
  'layout/api.ts: .join("|");': "a layout signature to compare two layouts, never shown",
  'commands/keys.ts: return [...parts, key].join("+");':
    "a shortcut's canonical form (Ctrl+Shift+K) for matching, not words",
  'commands/keys.ts: return canonicalShortcut(shortcut).split("+").map(keyName).join("+");':
    "joins key names into a shortcut (Shift+←); the key names are the finding, if any",
  "commands/keys.ts: return key.length === 1 ? key.toUpperCase() : key[0]?.toUpperCase() + key.slice(1);":
    {
      reason: "normalises a key name (k to K, escape to Escape) for matching, not words",
      count: 2,
    },
  'commands/keys.ts: return key.length === 1 && key.toUpperCase() === key.toLowerCase() && key !== " ";':
    { reason: "tests whether a key has case (a letter), not words", count: 2 },
  "commands/keys.ts: const alias = KEY_ALIASES[key.toLowerCase()];": KEY_MATCH,
  "commands/keys.ts: const m = MODIFIER_ALIASES[p.toLowerCase()];": KEY_MATCH,
  'palette/keys.ts: return (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";': KEY_MATCH,
  "commands/registry.ts: const typed = query.toLowerCase().trim().split(/\\s+/);": SEARCH,
  'commands/registry.ts: const whole = pieceScore(typed.join(" "), t);': SEARCH,
  "commands/registry.ts: const t = text.toLowerCase();": SEARCH,
  'new-project/new-project-state.ts: return s.normalize("NFD").replace(/\\p{M}/gu, "").toLowerCase().trim();':
    "case- and accent-blind matching for the template search, not words",
  'look/motion.ts: return Math.round(Number(m[1]) * (m[2]?.toLowerCase() === "s" ? 1000 : 1));':
    "reads a CSS time unit (s or ms), not words",
  'command-errors.ts: .join("\\n");':
    "the error's stack lines for the Output log, English by design",
  'output/log.ts: .join("\\n")}`;': OUTPUT,
  'output/log.ts: .join("\\n");': OUTPUT,
  'shell/ReportViewer.tsx: <ScrollText label={t("report.edits")} text={r.recentOperations.map(line).join("\\n")} />':
    REPORT,
  'shell/ReportViewer.tsx: `${e.level} ${e.source} ${e.text}${e.detail ? `\\n  ${e.detail.split("\\n").join("\\n  ")}` : ""}`,':
    { reason: REPORT, count: 2 },
  'shell/ReportViewer.tsx: .join("\\n")}': { reason: REPORT, count: 2 },
  'shell/ReportViewer.tsx: .map((e) => `${e.t} ${e.level} ${e.msg}${e.data ? ` ${JSON.stringify(e.data)}` : ""}`)':
    REPORT,
  "settings/transfer.ts: ? `Settings import kept ${shown(id)} for an extension that isn't installed`":
    OUTPUT,
  "settings/transfer.ts: : `Settings import kept ${shown(id)} from an older Kinetic`,": OUTPUT,
  'settings/transfer.ts: lines.push({ level: "warn", text: `Settings import skipped ${shown(s.id)}: ${s.reason}` });':
    OUTPUT,
  'settings/transfer.ts: lines.push({ level: "warn", text: "Settings import: the file holds no settings" });':
    OUTPUT,
  "settings/transfer.ts: text: `Settings import undo kept ${shown(id)}: changed since the import`,":
    OUTPUT,
  'panels/preview/safe-zones.ts: failure = { reason: ipcMessage(e), fix: "Try again.", step: null };':
    "the English fix for the Output line (owner decision 3); the toast says it by `step`, from its own key",
  'layout/validate.ts: problems: { id: "checks", oldTitle: "Problems", title: "Live Checks" },':
    "a saved layout's stored English default title, rewritten when a panel id is renamed (data, matched as stored; the tab shows the registry's translated title)",
  'extensions/check-count/index.ts: title: "Check count",': EXTENSION_NAME,
  'extensions/sandbox-status/index.ts: title: "Sandbox status",': EXTENSION_NAME,
  'extensions/read-only-status/index.ts: title: "Read-only status",': EXTENSION_NAME,
  'extensions/unsaved/index.ts: title: "Unsaved changes",': EXTENSION_NAME,
  'history.ts: `${n} project ${n === 1 ? "change" : "changes"} not saved to project.json (${unsavedCode || "disk error"})`,':
    "the Error the page's ending step rejects with: it goes to the diagnostics log (app-ending.ts), never on screen",
  'checks/builtin-sources.ts: if (p.file === undefined) return p.path.length > 0 ? p.path.join(".") : "";':
    "a JSON path into project.json (fps.value), shown verbatim like a file name",
};

/** Every finding of the guard in one file (script or CSS), in the shared finding format. */
export function textFindings(file: string, src: string): string[] {
  if (file.endsWith(".css"))
    return [...cssTexts(src), ...textBuilders(src, "css")].map((b) => finding(file, b.line));
  const jsx = /\.[jt]sx$/.test(file) ? jsxTexts(src) : [];
  return [
    ...jsx.map((h) => finding(file, h.line)),
    ...textLiterals(src)
      .filter((h) => hasText(h.text) || (KEY_SHAPE.test(h.text) && h.where !== "key"))
      .map((h) => finding(file, h.line)),
    ...keyCalls(src)
      .filter((c) => c.key === null)
      .map((c) => finding(file, c.line)),
    ...textBuilders(src).map((b) => finding(file, b.line)),
  ];
}

const fixture = (src: string): string[] => textFindings(join(UI_DIR, "x.tsx"), src);

describe("the literal-text guard finds", () => {
  it.each([
    ["JSX text", "<p>Save the file</p>"],
    ["a string child", '<p>{"Save"}</p>'],
    ["a template child", "<p>{`Saved ${n}`}</p>"],
    ["text after a value", "<p>{count} clips</p>"],
    ["text split over lines", "const a = (\n  <p>\n    Save the\n    file\n  </p>\n);"],
    ["aria-label in braces", '<IconButton aria-label={"Close"} />'],
    ["a quoted title", '<Button title="Open" />'],
    ["a label key", 'const row = { label: "Interface size" };'],
    ["a toast", 'toast("Saved.");'],
    ["an extension toast", 'api.toast("Hi");'],
    ["a joined title", '<Button title={"Open " + name} />'],
    ["a shortcut written out", "<Kbd>Ctrl+K</Kbd>"],
    ["a ternary child", '<p>{on ? "On" : off}</p>'],
    ["a placeholder", '<TextField placeholder="Search" />'],
    ["a description", 'const s = { description: "Kinetic fills in the file." };'],
    ["a notice", 'notice("Settings reset");'],
    ["a multi-line title", 'const c = {\n  title:\n    "Open Project",\n};'],
    ["a joined child, text first", '<p>{"Frame " + n}</p>'],
    ["a joined child, text last", '<p>{n + " clips"}</p>'],
    ["a joined child after a call", '<p>{String(n) + " clips"}</p>'],
    ["a value text", "<Slider aria-valuetext={`Frame ${f}`} />"],
    ["a description attribute", '<b aria-description="Opens it" />'],
    ["a role description", '<b aria-roledescription="slide" />'],
    ["an aria placeholder", '<b aria-placeholder="Search" />'],
    ["a value text function", "<Slider valueText={(v) => `${v} percent`} />"],
    ["a heading", '<Dialog heading="Settings" />'],
    ["children as an attribute", '<b children="Save" />'],
    ["children as a key", 'const p = { children: "Save" };'],
    ["a heading key", 'const p = { heading: "Settings" };'],
    ["a text key", 'return { text: "Project reloaded" };'],
    ["a text attribute", '<IconButton text="Fit" />'],
    ["a content attribute", '<Meta content="Kinetic" />'],
    ["an image alt", '<img alt="Logo" />'],
    ["a confirm", 'confirm("Delete it?");'],
    ["a confirm's literal title", 'confirm({ title: "Delete it?", action: t("a.b") });'],
    ["a confirm's literal body", 'confirm({ title: t("a.b"), body: "Gone for good." });'],
    ["a confirm's literal action", 'confirm({ title: t("a.b"), action: "Delete" });'],
    ["an alert", 'window.alert("Done");'],
    ["a failure helper", 'fail("Couldn\'t show it");'],
    ["a notify helper", 'deps.notify("Can\'t use it");'],
    ["an error line", 'setError("Type a name.");'],
    ["text content", 'el.textContent = "Save";'],
    ["the window title", 'document.title = "Kinetic";'],
    ["a pushed part", 'parts.push("project.json reloaded");'],
    ["a quoted object key", 'const s = { "label": "Save" };'],
    ["a one-word label", 'const s = { label: "fps" };'],
    ["JSX after return", "function f() {\n  return <p>Save</p>;\n}"],
    ["a raw key in an attribute", '<Row title="settings.section.video" />'],
    ["text in an attribute's nested element", '<Button title={<b title="Open" />} />'],
    ["a comparison with a capitalised name", '<B title={N<LIMIT ? "Few" : many} />'],
    ["an error's what", 'const e = { what: "Not a frame." };'],
    ["an error's fix", 'const e = { fix: "Type a number." };'],
    ["a segment's disabled reason", 'const o = { disabledReason: "Open a project first." };'],
  ])("%s", (_what, src) => {
    expect(fixture(src), src).toHaveLength(1);
  });

  it("a confirm's object argument is read by its keys: a danger variant is no text", () => {
    expect(fixture('confirm({ title: t("a.b"), action: t("c.d"), variant: "danger" });')).toEqual(
      [],
    );
  });

  it.each([
    ["a computed key", "t(key)"],
    ["a template key", "t(`a.${b}`)"],
    ["an extension's computed key", "api.t(prefix + name)"],
  ])("%s (dynamic key)", (_what, src) => {
    expect(fixture(src), src).toHaveLength(1);
    expect(keyCalls(src)).toEqual([{ line: src, key: null }]);
  });

  it.each([
    ["a kit prop's slot", 'interface P {\n  label: Text<"label">;\n}'],
    ["a prop of a few slots", 'interface P {\n  title?: Text<"tooltip" | "menu">;\n}'],
    ["a slot in a function's type", 'type F = { valueText: (v: number) => Text<"aria"> };'],
  ])("%s is a type, not text", (_what, src) => {
    expect(fixture(src), src).toEqual([]);
  });

  it.each([
    ["a method's declaration", "t(key: string, values?: Record<string, string>): ApiText;"],
    ["an optional parameter's declaration", "t(key?: string): string;"],
  ])("%s is no key call", (_what, src) => {
    expect(fixture(src), src).toEqual([]);
    expect(keyCalls(src)).toEqual([]);
  });

  it.each([
    ["a joined list", 'const s = parts.join(" · ");'],
    ["a plural suffix", 'const s = `${n} error${n === 1 ? "" : "s"}`;'],
    ["a count helper", 'const s = count(errors, "error");'],
    ["a plural helper", 'const s = plural(n, "clip", "clips");'],
    ["upper case in code", "const s = title.toUpperCase();"],
    ["a cache key join (needs an opt-out)", 'const k = ids.join(",");'],
    ["a plus join", 'const s = keys.join("+");'],
    ["a word choice on 1", 'const s = n === 1 ? "clip" : "clips";'],
    ["a choice on more than 1", 'const s = n > 1 ? "clips" : "clip";'],
    ["lower case in code", "const s = name.toLowerCase();"],
    ["locale upper case", "const s = name.toLocaleUpperCase();"],
    ["a textTransform style", '<b style={{ textTransform: "uppercase" }} />'],
    ["a textTransform write", 'el.style.textTransform = "uppercase";'],
    ["words glued with a middle dot", "const s = `${name} · Kinetic`;"],
  ])("%s (text builder)", (_what, src) => {
    expect(fixture(src), src).toHaveLength(1);
  });

  it("text after a join of mixed quote kinds", () => {
    expect(fixture('const s = `a${x}` + "b";\nconst el = <p>Save the file</p>;')).toHaveLength(1);
    expect(fixture("const s = \"a\" + 'b';\nconst el = <p>Save the file</p>;")).toHaveLength(1);
    expect(fixture('const s = " + " + `x`;\nconst el = <p>Save the file</p>;')).toHaveLength(1);
  });

  it("text-transform in CSS, but not none", () => {
    const css = (s: string): string[] => textFindings(join(UI_DIR, "x.css"), s);
    expect(css(".a { text-transform: uppercase; }")).toHaveLength(1);
    expect(css(".a { text-transform: capitalize; }")).toHaveLength(1);
    expect(css(".a { text-transform: none; }")).toEqual([]);
  });

  it("words in CSS content, but not symbols", () => {
    const css = (s: string): string[] => textFindings(join(UI_DIR, "x.css"), s);
    expect(css('.a::after { content: "Loading"; }')).toHaveLength(1);
    expect(css('.a::after { content: ""; }')).toEqual([]);
    expect(css('.a::after { content: "·"; }')).toEqual([]);
  });
});

describe("the literal-text guard leaves alone", () => {
  it.each([
    ["a key through t", '<Button title={t("app.open")} />'],
    // a category is an id of the CommandCategory union; its menu name is a key (menuName)
    ["a menu category", 'registerCommand({ id: "a.b", category: "File" });'],
    ["a class name", '<div className="k-x" />'],
    ["a value child", "<p>{name}</p>"],
    ["a label from a value", "<IconButton aria-label={label} />"],
    ["a key in an object", 'const s = { title: "settings.section.video" };'],
    ["a symbol child", "<p>{n} × {m}</p>"],
    ["an entity", "<p>&times;</p>"],
    ["a comparison in a title", '<Row title={mode === "dark" ? t("a.dark") : t("a.light")} />'],
    ["generics", 'const [x, setX] = useState<string>("");\nconst y = a < b && c > d;'],
    ["a toast with a value", 'toast(message, "warn");'],
    ["a keyed toast", 'toast(t("project.reloaded"));'],
    ["a tooltip of values", "<Row title={failed ? `${failed.message}\\n${dir}` : dir} />"],
    ["a comment", "// <p>Save the file</p>\nconst a = 1;"],
    ["a JSX comment", "<p>{/* Save the file */}</p>"],
    ["nested elements", "<p>\n  <Icon />\n  {label}\n</p>"],
    ["a JSX prop that is not text", '<Icon size="sm" tone="bad" />'],
    ["an apostrophe in a nested child", '<p>{on && <b>{t("a.b")}</b>}</p>'],
    ["a generic arrow function", "const id = <T,>(a: T) => a;"],
    ["a console object", 'console.log({ title: "debug" });'],
    ["an Output line", 'appendOutput({ level: "info", source: "Project", text: `Opened ${n}` });'],
    ["a console message", "console.error(`Command ${id} failed`, e);"],
    ["a key map", 'const names = { alt: "Alt" };'],
    ["an empty join", 'const s = chars.join("");'],
    ["a key joined in a registry", 'const s = { title: "settings." + "section.video" };'],
    ["an optional t", '<b title={t?.("a.b")} />'],
    ["a cast key", '<b title={t("a.b" as StringKey)} />'],
    ["a symbol in a value", "<Row aria-valuetext={`${a} / ${b}`} />"],
  ])("%s", (_what, src) => {
    expect(fixture(src), src).toEqual([]);
  });
});

describe("the literal-text guard over the UI", () => {
  const exempt = (f: string): boolean => Object.hasOwn(EXEMPT_FILES, rel(f));
  const files = [...uiSources("script"), ...uiSources("css")].filter((f) => !exempt(f));
  const found = files.flatMap((f) => textFindings(f, readFileSync(f, "utf8")));
  const { unlisted, stale, noReason } = checkOptOuts(found, OPT_OUTS);

  it("finds no literal text in the UI", () => {
    expect(unlisted).toEqual([]);
  });

  it("has no stale or unexplained opt-outs", () => {
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
    for (const key of Object.keys(OPT_OUTS)) expect(key, key).toMatch(/^[\w./-]+: \S/);
  });

  it("names exempt files that exist, each with a reason", () => {
    for (const [file, reason] of Object.entries(EXEMPT_FILES)) {
      expect(existsSync(join(UI_DIR, file)), file).toBe(true);
      expect(reason.trim(), file).not.toBe("");
    }
  });
});
