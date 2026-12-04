/**
 * Guard (value homes, spec "Consistency"): a command that edits a value asks for it with
 * `requestValue` (or, when it only means something with its panel open, declares `needsPanel`).
 * Nothing else may open a panel's editor: so no command module reaches into a panel's components
 * (where a field's editor handle lives, private to its module) or opens a kit field's editor
 * itself, and no UI module outside values/ and the kit exports an editor opener (the shape G
 * used before: `requestFrameEdit` / `onFrameEditRequest`; any exported name, or `export { … as … }`
 * alias, like `(request|open|start|begin|focus|show)…(Edit|Editor|Field)…` or `on…(Edit|Editor)…`;
 * `on…Field…` is left alone, as that is a field's own callback, `onFieldChange`). A command module is
 * one that registers commands or builds Command objects (`: Command[]`, `satisfies Command`). The
 * scan is checked against the old shape so it cannot pass by matching nothing.
 *
 * Known limits (ADR 0011): it reads names and imports, so a back door that has neither is not
 * seen: a store flag a panel watches to open its own editor ("editingFrame: true"), or an event
 * bus message a panel listens for. Reviews catch those; the rule they break is the same.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments, UI_DIR, uiSources } from "./look-scan.js";

const relPath = (f: string) => relative(UI_DIR, f).split(sep).join("/");

/** Where a relative import of `from` points, as a source file under src/ui, or null. */
function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(from), spec).replace(/\.js$/, "");
  for (const ext of [".ts", ".tsx"]) if (existsSync(base + ext)) return base + ext;
  return null;
}

/** What `code` (a module at `file`) does that only `requestValue` may do; one line per finding. */
export function commandFindings(file: string, code: string): string[] {
  const out: string[] = [];
  const text = stripComments(code, "ts");
  for (const m of text.matchAll(/\bfrom\s*["']([^"']+)["']/g)) {
    const to = resolveImport(file, m[1] as string);
    if (to?.endsWith(".tsx") && relPath(to).startsWith("panels/"))
      out.push(`${relPath(file)} imports the panel component ${relPath(to)}`);
  }
  if (/\bInlineNumberHandle\b/.test(text))
    out.push(`${relPath(file)} holds a field's editor handle`);
  if (/\.edit\s*\(/.test(text)) out.push(`${relPath(file)} opens a field's editor itself`);
  return out;
}

const OPENER =
  /^(?:(?:request|open|start|begin|focus|show)\w*(?:Edit|Editor|Field)|on\w*(?:Edit|Editor))\w*$/;

/** Editor openers a module exports (`requestFrameEdit`, `onFrameEditRequest`, `openNameEditor`,
    `focusNameField`), declared or in an export list (`export { x as requestFrameEdit }`). */
export function openerFindings(file: string, code: string): string[] {
  const text = stripComments(code, "ts");
  const names: string[] = [];
  for (const m of text.matchAll(
    /\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g,
  ))
    names.push(m[1] as string);
  for (const m of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}/g))
    for (const part of (m[1] as string).split(",")) {
      const name = part
        .trim()
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (name) names.push(name);
    }
  return names
    .filter((n) => OPENER.test(n))
    .map((n) => `${relPath(file)} exports the editor opener ${n}`);
}

const scripts = uiSources("script");
const read = (f: string) => readFileSync(f, "utf8");
/** Whether `code` registers commands or builds Command objects. */
export const buildsCommands = (code: string) =>
  /\bregister(?:Extension)?Command\b|:\s*Command\[\]|\bsatisfies\s+Command\b/.test(
    stripComments(code, "ts"),
  );
const isCommandModule = (f: string) =>
  relPath(f) !== "commands/registry.ts" && buildsCommands(read(f));
/** Where an opener could live: every UI module but the value-request layer and the kit itself
    (InlineNumber's `edit` handle is the home's own, reached only through registerValueHost). */
const openerScope = (f: string) => !/^(?:values|look\/kit)\//.test(relPath(f));

describe("value requests: the only way a command opens a field", () => {
  it("finds the modules that register commands", () => {
    const mods = scripts.filter(isCommandModule).map(relPath);
    expect(mods).toEqual(
      expect.arrayContaining(["panels/preview/commands.ts", "commands/defaults.ts"]),
    );
  });

  it("no command module reaches a panel's components or opens a field's editor", () => {
    expect(scripts.filter(isCommandModule).flatMap((f) => commandFindings(f, read(f)))).toEqual([]);
  });

  it("no UI module outside values/ and the kit exports an editor opener", () => {
    const mods = scripts.filter(openerScope);
    expect(mods.length).toBeGreaterThan(
      scripts.filter((f) => relPath(f).startsWith("panels/")).length,
    );
    expect(mods.flatMap((f) => openerFindings(f, read(f)))).toEqual([]);
  });

  it("catches the wider shapes: other verbs and nouns, export lists, Command[] builders", () => {
    const f = join(UI_DIR, "shell", "x.ts");
    expect(
      openerFindings(
        f,
        "export const focusNameField = () => {};\nexport class showFrameEditor {}\nconst a = 1;\nexport { a as beginTitleEdit, a as frameEditable };\nexport function onFieldChange() {}\nexport const onTitleEditRequest = 1;",
      ),
    ).toEqual([
      "shell/x.ts exports the editor opener focusNameField",
      "shell/x.ts exports the editor opener showFrameEditor",
      "shell/x.ts exports the editor opener onTitleEditRequest",
      "shell/x.ts exports the editor opener beginTitleEdit",
    ]);
    expect(openerScope(join(UI_DIR, "values", "requests.ts"))).toBe(false);
    expect(openerScope(join(UI_DIR, "look", "kit", "InlineNumber.tsx"))).toBe(false);
    expect(openerScope(f)).toBe(true);
    expect(buildsCommands("const cmds: Command[] = [];")).toBe(true);
    expect(buildsCommands("const go = { id: 'x' } satisfies Command;")).toBe(true);
    expect(buildsCommands("// satisfies Command\nconst x = 1;")).toBe(false);
  });

  it("catches the old shape: an exported opener, and a command importing the Transport", () => {
    const old = join(UI_DIR, "panels", "preview", "frame-edit.ts");
    expect(
      openerFindings(
        old,
        "export function onFrameEditRequest(l) {}\nexport function requestFrameEdit() {}",
      ),
    ).toEqual([
      "panels/preview/frame-edit.ts exports the editor opener onFrameEditRequest",
      "panels/preview/frame-edit.ts exports the editor opener requestFrameEdit",
    ]);
    const cmd = join(UI_DIR, "panels", "preview", "commands.ts");
    expect(
      commandFindings(
        cmd,
        'import { Transport } from "./Transport.js";\nconst r: InlineNumberHandle = x; r.edit();',
      ),
    ).toEqual([
      "panels/preview/commands.ts imports the panel component panels/preview/Transport.tsx",
      "panels/preview/commands.ts holds a field's editor handle",
      "panels/preview/commands.ts opens a field's editor itself",
    ]);
  });
});
