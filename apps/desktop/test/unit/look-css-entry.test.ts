import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { kitClasses, selectedClasses } from "./look-scan.js";

const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");
const read = (rel: string) => readFileSync(join(uiDir, rel), "utf8");

describe("panel stylesheets travel with their panels", () => {
  it("the look entry imports no panel stylesheet", () => {
    expect(read("look/index.css")).not.toMatch(/panels\//);
  });
  it("each panel stylesheet is imported by its panel module", () => {
    expect(read("panels/Checks.tsx")).toMatch(/import "\.\/checks\.css"/);
    expect(read("panels/preview/PreviewPanel.tsx")).toMatch(/import "\.\/preview\.css"/);
  });
});

describe("the kit stylesheet holds only the kit", () => {
  it("kit.css defines only kit classes", () => {
    // a kit component's class, or one the showcase writes itself (k-kit*)
    const kit = kitClasses();
    const showcase = showcaseClasses();
    const known = (c: string) =>
      kit.has(c) || kit.has(c.split("--")[0] as string) || showcase.has(c);
    const foreign = selectedClasses(read("look/kit.css")).filter((c) => !known(c));
    expect(foreign).toEqual([]);
  });

  it("the shell and commands bring their own stylesheets", () => {
    expect(read("shell/App.tsx")).toMatch(/import "\.\/shell\.css"/);
    for (const f of ["commands/Palette.tsx", "commands/ShortcutList.tsx"])
      expect(read(f), f).toMatch(/import "(?:\.\.\/commands|\.)\/commands\.css"/);
  });
});

/** Classes the showcase writes itself. */
function showcaseClasses(): Set<string> {
  return new Set(
    [...read("look/KitShowcase.tsx").matchAll(/(?<![\w-])k-[a-z0-9][\w-]*/gi)].map((m) =>
      m[0].toLowerCase(),
    ),
  );
}

/** Names exported from a module: `export function X`, `export const X`, `export { X }`. */
function exportedNames(src: string): string[] {
  const names = [
    ...src.matchAll(/^export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_]\w*)/gm),
  ].map((m) => m[1] as string);
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm))
    for (const part of (m[1] as string).split(","))
      names.push((part.split(/\s+as\s+/).pop() as string).trim());
  return names.filter(Boolean);
}

describe("the showcase shows the whole kit", () => {
  it("the showcase shows every kit primitive and every icon", () => {
    const showcase = read("look/KitShowcase.tsx");
    const components = readdirSync(join(uiDir, "look", "kit"))
      .filter((n) => n.endsWith(".tsx"))
      .flatMap((n) => exportedNames(read(`look/kit/${n}`)).map((x) => [n, x] as const))
      // components only: a capitalised name; hooks, helpers and types are not rendered
      .filter(([, x]) => /^[A-Z]/.test(x) && !/^[A-Z0-9_]+$/.test(x));
    const icons = exportedNames(read("look/icons.tsx")).filter(
      (x) => /^[A-Z]/.test(x) && x !== "IconSizeProvider",
    );
    const missing = [...components.map(([, x]) => x), ...icons].filter(
      (x) => !new RegExp(`<${x}(?![\\w])`).test(showcase),
    );
    expect(missing).toEqual([]);
    // the lists are not empty by accident
    expect(components.length).toBeGreaterThan(15);
    expect(icons.length).toBeGreaterThan(10);
    expect(components.map(([, x]) => x)).toContain("BadgeGroup");
  });
});
