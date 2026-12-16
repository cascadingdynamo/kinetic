/**
 * Prop and modifier metadata (M3 Task 50): every prop can carry a title, a description and (for
 * numbers) a unit from the AX word list; every modifier a summary. The Inspector reads its labels,
 * units and tooltips from here, agents and the generated docs read the same words.
 */
import { describe, expect, it } from "vitest";
import { BUILTIN_COMPONENTS } from "../src/builtins/index.js";
import { defineComponent } from "../src/component.js";
import {
  componentMetadataProblems,
  modifierMetadataProblems,
  propMetadataProblems,
} from "../src/metadata.js";
import { defineModifier } from "../src/modifiers/define.js";
import { BUILTIN_MODIFIERS } from "../src/modifiers/registry.js";
import { p, propDefProblem } from "../src/props.js";
import { measuresTimeInSeconds, namesUnit, UNIT_WORDS } from "../src/units.js";

describe("built-in metadata (the guard)", () => {
  it("every built-in component's props have a title, a description and, for numbers, a unit", () => {
    for (const def of BUILTIN_COMPONENTS.values())
      expect(componentMetadataProblems(def), def.name).toEqual([]);
  });

  it("every built-in modifier has a summary, and its props are described", () => {
    for (const def of BUILTIN_MODIFIERS.values())
      expect(modifierMetadataProblems(def), def.type).toEqual([]);
  });
});

describe("p.* carries the metadata", () => {
  it("puts title, description and unit in meta, and leaves them out when not given", () => {
    const d = p.number({ min: 0, title: "Width", description: "How wide.", unit: "pixels" });
    expect(d.meta).toEqual({ min: 0, title: "Width", description: "How wide.", unit: "pixels" });
    expect(p.number().meta).toEqual({});
    expect(p.text({ title: "Text", description: "The words." }).meta).toEqual({
      title: "Text",
      description: "The words.",
    });
    expect(p.color({ title: "Fill" }).meta.title).toBe("Fill");
    expect(p.boolean({ title: "On" }).meta.title).toBe("On");
    expect(p.select({ options: ["a"], title: "Pick" }).meta.title).toBe("Pick");
    expect(p.asset({ kind: "font", title: "Font" }).meta.title).toBe("Font");
    expect(p.list(p.text(), { title: "Lines" }).meta.title).toBe("Lines");
    expect(p.object({ a: p.text() }, { title: "Pair" }).meta.title).toBe("Pair");
  });
});

describe("metadata that is wrong is refused when a component or modifier is defined", () => {
  const draw = () => {};
  const component = (props: Record<string, unknown>) =>
    defineComponent({ name: "M", props: props as never, draw });

  it("refuses a unit outside the word list", () => {
    const bad = p.number({ unit: "inches" as never });
    expect(propDefProblem(bad)).toMatch(/unit "inches" is not one of: frames, pixels/);
    expect(() => component({ w: bad })).toThrow(/prop "w".*unit "inches"/);
  });

  it("refuses a unit on a prop that is not a number", () => {
    const bad = { ...p.text(), meta: { unit: "pixels" } };
    expect(propDefProblem(bad)).toMatch(/only a number prop has a unit/);
  });

  it("loads a project component whose words mention seconds (words about content, not units)", () => {
    const clock = component({
      hand: p.color({ title: "Hand Color", description: "The color of the seconds hand." }),
      fade: p.int({ description: "A 1 second fade, in frames.", unit: "frames" }),
    });
    expect(clock.name).toBe("M");
  });

  it("refuses an empty title or description, and a word that is not text", () => {
    expect(propDefProblem(p.text({ title: " " }))).toMatch(/title is empty/);
    expect(propDefProblem(p.text({ description: "" }))).toMatch(/description is empty/);
    expect(propDefProblem({ ...p.text(), meta: { title: 5 } })).toBe("its title must be text");
  });

  it("names a wrong word as the prop's problem, not as a bad prop definition", () => {
    expect(() => component({ w: p.number({ unit: "inches" as never }) })).toThrow(
      'Component "M": prop "w": unit "inches" is not one of:',
    );
    expect(() => component({ w: p.text }), "a structural problem keeps its wording").toThrow(
      'Component "M": prop "w" is not a prop definition (did you write p.text instead of p.text()?)',
    );
    const mod = { type: "Glow", summary: "Glows.", apply: () => {} };
    expect(() => defineModifier({ ...mod, props: { r: p.text({ title: "" }) } })).toThrow(
      'Modifier "Glow": prop "r": its title is empty',
    );
  });

  it("checks inside lists and objects, naming the path", () => {
    const bad = p.object({ w: p.number({ unit: "miles" as never }) });
    expect(propDefProblem(bad)).toMatch(/^w: unit "miles"/);
  });

  it("a modifier without a summary is refused", () => {
    const ok = { type: "Glow", summary: "Glows.", props: {}, apply: () => {} };
    expect(defineModifier(ok).summary).toBe("Glows.");
    expect(() => defineModifier({ ...ok, summary: "" })).toThrow(/summary/);
    expect(() => defineModifier({ ...ok, summary: undefined as never })).toThrow(/summary/);
  });
});

describe("the completeness check (what the guard runs)", () => {
  it("names each gap", () => {
    expect(
      propMetadataProblems("Thing", {
        w: p.number(),
        label: p.text({ title: "Label" }),
        pair: p.object({ a: p.int({ title: "A", description: "The a." }) }, { title: "Pair" }),
      }),
    ).toEqual([
      'Thing: prop "w" has no title',
      'Thing: prop "w" has no description',
      'Thing: prop "w" has no unit (one of: frames, pixels, degrees, fraction 0–1, percent, place, frames per second, multiplier, count)',
      'Thing: prop "label" has no description',
      'Thing: prop "pair" has no description',
      'Thing: prop "pair.a" has no unit (one of: frames, pixels, degrees, fraction 0–1, percent, place, frames per second, multiplier, count)',
    ]);
  });

  it("walks the fields of a list's item object (the Inspector shows them as rows)", () => {
    const words = { title: "Rows", description: "The rows." };
    expect(
      propMetadataProblems("Thing", {
        rows: p.list(p.object({ v: p.number({ ...words, unit: "pixels" }), n: p.text() }), words),
      }),
    ).toEqual([
      'Thing: prop "rows.item.n" has no title',
      'Thing: prop "rows.item.n" has no description',
    ]);
  });

  it("refuses seconds for time in a built-in's title, description and summary", () => {
    expect(
      propMetadataProblems("Thing", {
        d: p.int({ title: "Delay (secs)", description: "How long, in seconds.", unit: "frames" }),
        r: p.number({
          title: "Rate",
          description: "Speed in frames per second.",
          unit: "frames per second",
        }),
      }),
    ).toEqual([
      'Thing: prop "d": its title measures time in seconds: Kinetic\'s time is whole frames',
      'Thing: prop "d": its description measures time in seconds: Kinetic\'s time is whole frames',
    ]);
    const glow = defineModifier({
      type: "Glow",
      summary: "Glows for 2 seconds.",
      props: {},
      apply: () => {},
    });
    expect(modifierMetadataProblems(glow)).toEqual([
      'Modifier "Glow": its summary measures time in seconds: Kinetic\'s time is whole frames',
    ]);
  });
});

describe("the unit words", () => {
  it("each word is recognized in a description, and seconds are not a unit", () => {
    for (const w of UNIT_WORDS) expect(namesUnit(`How much, in ${w}.`), w).toBe(true);
    expect(namesUnit("How long, in seconds.")).toBe(false);
    expect(measuresTimeInSeconds("How long, in seconds.")).toBe(true);
    expect(measuresTimeInSeconds("The second half.")).toBe(false);
    expect(measuresTimeInSeconds("24 frames per second.")).toBe(false);
  });
});
