/**
 * Guard (value homes, spec "Consistency"): a command that edits a value asks for it with
 * `requestValue` (or, when it only means something with its panel open, declares `needsPanel`).
 * Nothing else may open a panel's editor: so no command module reaches into a panel's components
 * (where a field's editor handle lives, private to its module) or opens a kit field's editor
 * itself, and no panel module exports an editor opener (the shape G used before:
 * `requestFrameEdit` / `onFrameEditRequest`). An import scan, run over every module that
 * registers commands; the scan is checked against the old shape so it cannot pass by matching
 * nothing.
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

/** Editor openers a panel module exports (`requestFrameEdit`, `onFrameEditRequest`, `openNameEditor`). */
export function openerFindings(file: string, code: string): string[] {
  const text = stripComments(code, "ts");
  return [
    ...text.matchAll(
      /\bexport\s+(?:async\s+)?(?:function\*?|const|let)\s+((?:request|open|on|start|begin)\w*Edit\w*)/g,
    ),
  ].map((m) => `${relPath(file)} exports the editor opener ${m[1]}`);
}

const scripts = uiSources("script");
const read = (f: string) => readFileSync(f, "utf8");
const isCommandModule = (f: string) =>
  relPath(f) !== "commands/registry.ts" &&
  /\bregister(?:Extension)?Command\b/.test(stripComments(read(f), "ts"));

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

  it("no panel module exports an editor opener", () => {
    const panels = scripts.filter((f) => relPath(f).startsWith("panels/"));
    expect(panels.flatMap((f) => openerFindings(f, read(f)))).toEqual([]);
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
