import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { kitClasses, selectedClasses, stripComments, uiFiles } from "./look-scan.js";

const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");
const read = (rel: string) => readFileSync(join(uiDir, rel), "utf8");
/** Script source without comments (an import or a tag named in a comment is not one). */
const code = (rel: string) => stripComments(read(rel), "ts");

describe("panel stylesheets travel with their panels", () => {
  it("the look entry imports no panel stylesheet", () => {
    expect(read("look/index.css")).not.toMatch(/panels\//);
  });
  it("each panel stylesheet is imported by its panel module", () => {
    expect(code("panels/Checks.tsx")).toMatch(/import "\.\/checks\.css"/);
    expect(code("panels/preview/PreviewPanel.tsx")).toMatch(/import "\.\/preview\.css"/);
  });
});

/** Source with string and template contents blanked (a `<Name` inside a string is not a use). */
function withoutStrings(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (m) =>
    m.replace(/[^\n]/g, " "),
  );
}

/** Class names written in the showcase's code (not its comments). */
function showcaseClasses(): Set<string> {
  return new Set(
    [...code("look/KitShowcase.tsx").matchAll(/(?<![\w-])k-[a-z0-9][\w-]*/gi)].map((m) =>
      m[0].toLowerCase(),
    ),
  );
}

describe("the kit stylesheet holds only the kit", () => {
  it("kit.css defines only kit classes", () => {
    // a kit component's class, or a showcase class (k-kit*) the showcase really writes
    const kit = kitClasses();
    const showcase = showcaseClasses();
    const known = (c: string) =>
      kit.has(c) ||
      kit.has(c.split("--")[0] as string) ||
      (/^k-kit(?:-|$)/.test(c) && showcase.has(c));
    const foreign = selectedClasses(read("look/kit.css")).filter((c) => !known(c));
    expect(foreign).toEqual([]);
  });

  it("the shell and commands bring their own stylesheets", () => {
    expect(code("shell/App.tsx")).toMatch(/import "\.\/shell\.css"/);
    for (const f of ["commands/Palette.tsx", "commands/ShortcutList.tsx"])
      expect(code(f), f).toMatch(/import "(?:\.\.\/commands|\.)\/commands\.css"/);
    // a comment is not an import
    expect(stripComments('// import "./shell.css";\nconst a = 1;', "ts")).not.toMatch(/shell\.css/);
  });
});

/**
 * Names a module exports that could be components: `export function X`, `export const X`,
 * `export class X`, `export default function X`, `export default X`, `export { X as Y }`,
 * `export { X } from "..."`, `export * as X from`. Anonymous default exports take the file's name.
 * Comments are ignored; types are not components.
 */
export function exportedNames(file: string, rawSrc: string): string[] {
  const src = stripComments(rawSrc, "ts");
  const names: string[] = [];
  for (const m of src.matchAll(
    /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\s*\*?|const|let|class)\s+([A-Za-z_]\w*)/gm,
  ))
    names.push(m[1] as string);
  for (const m of src.matchAll(
    /^\s*export\s+default\s+(?!(?:async\s+)?(?:function|class)\b)(.+)/gm,
  )) {
    const id = /^([A-Za-z_]\w*)\s*;?\s*$/.exec((m[1] as string).trim())?.[1];
    const base = (file.split("/").pop() ?? file).replace(/\.\w+$/, "");
    names.push(id ?? base.charAt(0).toUpperCase() + base.slice(1));
  }
  if (/^\s*export\s+default\s+(?:async\s+)?(?:function|class)\s*[({]/m.test(src)) {
    const base = (file.split("/").pop() ?? file).replace(/\.\w+$/, "");
    names.push(base.charAt(0).toUpperCase() + base.slice(1));
  }
  for (const m of src.matchAll(/^\s*export\s*\{([^}]*)\}/gm))
    for (const part of (m[1] as string).split(","))
      if (!/^\s*type\s/.test(part)) names.push((part.split(/\s+as\s+/).pop() as string).trim());
  for (const m of src.matchAll(/^\s*export\s*\*\s*as\s+([A-Za-z_]\w*)/gm))
    names.push(m[1] as string);
  return names.filter((x) => /^[A-Z]/.test(x) && !/^[A-Z0-9_]+$/.test(x));
}

/** The names (of `exports`) the showcase source does not render as `<Name` in its code. */
export function notShown(exports: string[], showcaseSrc: string): string[] {
  const text = withoutStrings(stripComments(showcaseSrc, "ts"));
  return exports.filter((x) => !new RegExp(`<${x}(?![\\w.])`).test(text));
}

describe("the showcase shows the whole kit", () => {
  it("the showcase shows every kit primitive and every icon", () => {
    const kitFiles = uiFiles(/\.tsx?$/, join(uiDir, "look", "kit"));
    const components = kitFiles.flatMap((f) =>
      exportedNames(relative(uiDir, f).split(sep).join("/"), readFileSync(f, "utf8")),
    );
    const icons = exportedNames("look/icons.tsx", read("look/icons.tsx")).filter(
      (x) => x !== "IconSizeProvider",
    );
    const missing = notShown([...components, ...icons], read("look/KitShowcase.tsx"));
    expect(missing).toEqual([]);
    // the lists are not empty by accident
    expect(components.length).toBeGreaterThan(15);
    expect(icons.length).toBeGreaterThan(10);
    expect(components).toContain("BadgeGroup");
  });

  it("it catches the ways around it", () => {
    const names = (file: string, src: string) => exportedNames(file, src);
    expect(names("look/kit/Orb.tsx", "export default function Orb() {}")).toEqual(["Orb"]);
    expect(names("look/kit/Orb.tsx", "export default function () {}")).toEqual(["Orb"]);
    expect(names("look/kit/Orb.tsx", "const Orb = () => 1;\nexport default Orb;")).toEqual(["Orb"]);
    expect(names("look/kit/Orb.tsx", "export default memo(Inner);")).toEqual(["Orb"]);
    expect(names("look/kit/sub/Zork.ts", "export const Zork = () => null;")).toEqual(["Zork"]);
    expect(names("look/kit/index.ts", 'export { Zork as Gnu, type T } from "./Zork";')).toEqual([
      "Gnu",
    ]);
    expect(names("look/kit/index.ts", 'export * as Ns from "./Zork";')).toEqual(["Ns"]);
    expect(names("look/kit/Zork.tsx", "// export function Zork() {}\nexport type T = 1;")).toEqual(
      [],
    );
    expect(
      names("look/kit/Zork.tsx", "export function useZork() {}\nexport const MAX = 1;"),
    ).toEqual([]);
    // the kit walk reaches subfolders and .ts files
    expect(uiFiles(/\.tsx?$/, join(uiDir, "look", "kit")).length).toBeGreaterThan(15);
    // a name in a comment, a string or a template is not a use
    expect(notShown(["Zork"], "// <Zork />\nconst a = 1;")).toEqual(["Zork"]);
    expect(notShown(["Zork"], "/* <Zork /> */")).toEqual(["Zork"]);
    expect(notShown(["Zork"], 'const s = "<Zork />";')).toEqual(["Zork"]);
    expect(notShown(["Zork"], "const s = `<Zork />`;")).toEqual(["Zork"]);
    expect(notShown(["Zork"], "const Zork = 1; <ZorkX />")).toEqual(["Zork"]);
    expect(notShown(["Zork"], "<Zork />")).toEqual([]);
    expect(notShown(["Zork"], "<Zork a={1}>x</Zork>")).toEqual([]);
  });

  it("the showcase has an open dialog, not only a button that opens one", () => {
    expect(withoutStrings(code("look/KitShowcase.tsx"))).toMatch(/<Dialog\s+inline\s+open/);
  });
});

/** What may live in `look/` (every guard exempts the folder, so it holds only the look system). */
const LOOK_ALLOWED =
  /^look\/(?:index\.css|tokens\.css|kit\.css|icons\.tsx|motion\.ts|KitShowcase\.tsx|kit\/.+)$/;

/** The `look/` files that are not on the allow-list. */
export function lookIntruders(paths: string[]): string[] {
  return paths.filter((p) => p.startsWith("look/") && !LOOK_ALLOWED.test(p));
}

/**
 * Opt-outs: `"look/<path>": "<reason>"`. None today. A stale entry fails, so each goes when its
 * file does.
 */
const LOOK_OPT_OUTS: Record<string, string> = {};

describe("look/ holds only the look system", () => {
  const all = uiFiles(/./).map((f) => relative(uiDir, f).split(sep).join("/"));

  it("only the allowed files live in look/", () => {
    const found = lookIntruders(all);
    expect(found.filter((p) => !(p in LOOK_OPT_OUTS))).toEqual([]);
    expect(Object.keys(LOOK_OPT_OUTS).filter((k) => !found.includes(k))).toEqual([]);
    for (const [k, reason] of Object.entries(LOOK_OPT_OUTS)) expect(reason.trim(), k).not.toBe("");
  });

  it("the allow-list catches its samples", () => {
    expect(
      lookIntruders([
        "look/Timeline.tsx",
        "look/panels/x.tsx",
        "look/kit.ts",
        "look/icons.tsx.bak",
        "look/sub/kit/Button.tsx",
        "look/motion.tsx",
      ]),
    ).toHaveLength(6);
    expect(
      lookIntruders([
        "look/kit/Button.tsx",
        "look/kit/sub/Orb.ts",
        "look/icons.tsx",
        "look/KitShowcase.tsx",
        "shell/App.tsx",
      ]),
    ).toEqual([]);
  });

  it("only the shell imports the showcase", () => {
    const importers = uiFiles(/\.(?:[mc]?[jt]s|[jt]sx)$/)
      .map((f) => relative(uiDir, f).split(sep).join("/"))
      .filter((p) => !p.startsWith("look/"))
      .filter((p) => /KitShowcase(?:\.js)?["']/.test(code(p)));
    expect(importers).toEqual(["shell/App.tsx"]);
  });
});
