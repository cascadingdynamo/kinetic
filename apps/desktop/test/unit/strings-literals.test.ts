// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures are source text that holds template literals
/**
 * The literal-text guard (#21, docs/guide/strings.md): UI code shows no words of its own. Every
 * string comes from the strings file through `t`, so it can be linted and translated.
 *
 * It reads every UI source (`uiSources`, look-scan.ts) and reports:
 *  - text between JSX tags and literals that are JSX children (`jsxTexts`);
 *  - literals given as shown text: `title`, `aria-label`, `placeholder`, `label` and the other
 *    TEXT_PROPS, the object keys TEXT_PROPS and TEXT_KEYS, and the first argument of `toast(` and
 *    `notice(` (`textLiterals`; a key-shaped literal is a key, not text);
 *  - a computed key: `t(key)`, `` t(`a.${b}`) `` (`keyCalls`);
 *  - code that builds or re-cases text: `.join(" · ")`, `plural(`/`count(`, `=== 1 ? "" : "s"`,
 *    `toUpperCase`, and `text-transform` in CSS (`textBuilders`).
 * Known limits: text in a plain constant (`const MSG = "Saved"` passed on by name), text built in
 * a variable, and `index.html` (outside `uiSources`).
 *
 * Until the sweep (plan Tasks 19 and 20), files that still hold literals are listed in
 * NOT_YET_SWEPT with their exact count of findings. A listed file may not gain a finding, and
 * when it loses one its count must go down, so the list only shrinks; every other file, new ones
 * included, is held to zero.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  finding,
  hasText,
  jsxTexts,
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
  "look/KitShowcase.tsx":
    "demo text for the kit snapshots, dev only: sample words that show the kit, not app copy",
};

const CLASS_LIST = "joins class names, not words";
/**
 * Findings that are not shown text: `"<path>: <source line>": "<reason>"` (or `{ reason, count }`
 * for several identical lines). A stale entry fails, so each goes when its line does.
 */
const OPT_OUTS: Record<string, OptOut> = {
  'look/kit/Button.tsx: .join(" ");': CLASS_LIST,
  'look/kit/IconButton.tsx: .join(" ");': CLASS_LIST,
  'look/kit/EmptyState.tsx: .join(" ");': CLASS_LIST,
  'look/kit/Notice.tsx: .join(" ");': CLASS_LIST,
  'look/kit/Dialog.tsx: .join(" ")}': CLASS_LIST,
  'look/icons.tsx: .join(" ");': CLASS_LIST,
  'look/kit/RowButton.tsx: className={["k-rowbtn", className].filter(Boolean).join(" ")}':
    CLASS_LIST,
  'look/kit/Kbd.tsx: return <kbd className={["k-kbd", className].filter(Boolean).join(" ")}>{children}</kbd>;':
    CLASS_LIST,
  'layout/api.ts: .map((b) => `${[b.x, b.y, b.w, b.h].map(Math.round).join(",")}:${b.panels.join(",")}`)':
    { reason: "a layout signature to compare two layouts, never shown", count: 2 },
  'layout/api.ts: .join("|");': "a layout signature to compare two layouts, never shown",
  'commands/keys.ts: return [...parts, key].join("+");':
    "a shortcut's canonical form (Ctrl+Shift+K) for matching, not words",
  'commands/keys.ts: .join("+");':
    "joins key names into a shortcut (Shift+←); the key names are the finding, if any",
  "commands/keys.ts: return key.length === 1 ? key.toUpperCase() : key[0]?.toUpperCase() + key.slice(1);":
    {
      reason: "normalises a key name (k to K, escape to Escape) for matching, not words",
      count: 2,
    },
  'commands/keys.ts: return key.length === 1 && key.toUpperCase() === key.toLowerCase() && key !== " ";':
    "tests whether a key has case (a letter), not words",
  'checks/builtin-sources.ts: if (p.file === undefined) return p.path.length > 0 ? p.path.join(".") : "";':
    "a JSON path into project.json (fps.value), shown verbatim like a file name",
};

/**
 * Files that still show literal text, with their exact number of findings, until the sweep moves
 * the text into the strings file (Task 19: shell, commands, project and diagnostics; Task 20:
 * everything else, then this list goes). Lower a count when a literal goes; never raise one.
 */
const NOT_YET_SWEPT: Record<string, number> = {
  "checks/builtin-sources.ts": 3,
  "command-errors.ts": 3,
  "commands/Palette.tsx": 6,
  "commands/ShortcutList.tsx": 3,
  "commands/defaults.ts": 5,
  "commands/keys.ts": 1,
  "commands/project.ts": 4,
  "extension-api/host.ts": 1,
  "extensions/check-count/CheckCount.tsx": 5,
  "extensions/check-count/index.ts": 1,
  "extensions/sandbox-status/index.ts": 1,
  "layout/api.ts": 5,
  "layout/commands.ts": 5,
  "layout/drag.ts": 2,
  "layout/validate.ts": 1,
  "look/kit/Dialog.tsx": 1,
  "look/kit/Toast.tsx": 3,
  "output/OutputPanel.tsx": 6,
  "output/log.ts": 2,
  "panels/Checks.tsx": 5,
  "panels/PanelErrorBoundary.tsx": 3,
  "panels/builtins.tsx": 5,
  "panels/preview/GoToFrame.tsx": 3,
  "panels/preview/PreviewPanel.tsx": 6,
  "panels/preview/SafeArea.tsx": 2,
  "panels/preview/Transport.tsx": 11,
  "panels/preview/commands.ts": 18,
  "panels/preview/format.ts": 2,
  "project.ts": 4,
  "shell/App.tsx": 4,
  "shell/CrashDialog.tsx": 10,
  "shell/Dock.tsx": 10,
  "shell/FileDropOverlay.tsx": 6,
  "shell/PlaybackStatus.tsx": 4,
  "shell/ReportViewer.tsx": 26,
  "shell/SettingsDialog.tsx": 16,
  "shell/StartScreen.tsx": 6,
  "store.ts": 2,
};

/** Every finding of the guard in one file (script or CSS), in the shared finding format. */
export function textFindings(file: string, src: string): string[] {
  if (file.endsWith(".css")) return textBuilders(src, "css").map((b) => finding(file, b.line));
  const jsx = /\.[jt]sx$/.test(file) ? jsxTexts(src) : [];
  return [
    ...jsx.map((h) => finding(file, h.line)),
    ...textLiterals(src)
      .filter((h) => hasText(h.text))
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
  ])("%s", (_what, src) => {
    expect(fixture(src), src).toHaveLength(1);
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
    ["a joined list", 'const s = parts.join(" · ");'],
    ["a plural suffix", 'const s = `${n} error${n === 1 ? "" : "s"}`;'],
    ["a count helper", 'const s = count(errors, "error");'],
    ["a plural helper", 'const s = plural(n, "clip", "clips");'],
    ["upper case in code", "const s = title.toUpperCase();"],
    ["a cache key join (needs an opt-out)", 'const k = ids.join(",");'],
    ["a plus join", 'const s = keys.join("+");'],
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
});

describe("the literal-text guard leaves alone", () => {
  it.each([
    ["a key through t", '<Button title={t("app.open")} />'],
    ["a key-shaped title", '<Row title="kinetic.appearance.uiScale" />'],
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
  ])("%s", (_what, src) => {
    expect(fixture(src), src).toEqual([]);
  });
});

describe("the literal-text guard over the UI", () => {
  const exempt = (f: string): boolean => Object.hasOwn(EXEMPT_FILES, rel(f));
  const files = [...uiSources("script"), ...uiSources("css")].filter((f) => !exempt(f));
  const found = files.flatMap((f) => textFindings(f, readFileSync(f, "utf8")));
  const { unlisted, stale, noReason } = checkOptOuts(found, OPT_OUTS);

  it("finds no literal text outside the files the sweep has yet to reach", () => {
    const perFile = new Map<string, number>();
    for (const f of unlisted) {
      const file = f.slice(0, f.indexOf(": "));
      perFile.set(file, (perFile.get(file) ?? 0) + 1);
    }
    const outside = unlisted.filter(
      (f) => !Object.hasOwn(NOT_YET_SWEPT, f.slice(0, f.indexOf(": "))),
    );
    expect(outside).toEqual([]);
    expect(Object.fromEntries(perFile)).toEqual(NOT_YET_SWEPT);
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

  it("lists only files that exist, each with at least one finding", () => {
    for (const [file, n] of Object.entries(NOT_YET_SWEPT)) {
      expect(existsSync(join(UI_DIR, file)), file).toBe(true);
      expect(n, file).toBeGreaterThan(0);
    }
  });
});
