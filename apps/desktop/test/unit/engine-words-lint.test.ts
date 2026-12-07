/**
 * The built-in components' and modifiers' words (engine PropMeta and modifier summaries, Task 50)
 * are UI text: the Inspector shows a title as a field label and a description as its tooltip.
 * They live in the engine as plain English, so the copy lint reads them here, by the slot they
 * will fill, before any translation key is derived from them.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type PropDef } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import type { Slot } from "../../src/shared/strings/index.js";
import { lintEntry } from "../../src/shared/strings/lint.js";

function findings(owner: string, props: Record<string, PropDef>): string[] {
  const out: string[] = [];
  const check = (key: string, text: string | undefined, slot: Slot, note: string) => {
    if (text === undefined) return;
    for (const f of lintEntry(key, { text, slot, note }, { optOuts: {} }))
      out.push(`${key}: ${f.rule}: ${f.message}`);
  };
  for (const [name, d] of Object.entries(props)) {
    check(`${owner}.${name}.title`, d.meta.title, "label", `Inspector field label of ${name}.`);
    check(`${owner}.${name}.description`, d.meta.description, "tooltip", `Tooltip of ${name}.`);
  }
  return out;
}

describe("built-in prop and modifier words pass the copy lint", () => {
  it("component prop titles are labels and descriptions are tooltips", () => {
    for (const def of BUILTIN_COMPONENTS.values())
      expect(findings(`components.${def.name}`, def.props), def.name).toEqual([]);
  });

  it("modifier summaries are descriptions, their props like components'", () => {
    for (const def of BUILTIN_MODIFIERS.values()) {
      const key = `modifiers.${def.type}`;
      expect(findings(key, def.props), def.type).toEqual([]);
      const summary = lintEntry(
        `${key}.summary`,
        { text: def.summary, slot: "description", note: "What the modifier does." },
        { optOuts: {} },
      );
      expect(summary, def.type).toEqual([]);
    }
  });
});
