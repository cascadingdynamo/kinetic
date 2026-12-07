/**
 * A prop's and a modifier's words as the Inspector shows them (Task 30, `ui/prop-words.ts`): a
 * built-in's are strings keys (translated), with the engine's English, then the prop's name, as
 * the fallbacks; a project component's are the user's own text, shown as written. The keys come
 * from the one shared builder (`shared/strings/engine-words.ts`), the generator's too.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type PropDef } from "@kinetic/engine";
import { afterEach, describe, expect, it } from "vitest";
import { componentTable } from "../../src/shared/component-table.js";
import { engineComponents } from "../../src/shared/strings/en/engine-components.js";
import { engineModifiers } from "../../src/shared/strings/en/engine-modifiers.js";
import {
  LIST_ITEM,
  modifierSummaryKey,
  propWordKey,
} from "../../src/shared/strings/engine-words.js";
import { setLocale } from "../../src/shared/strings/index.js";
import { setPageComponents } from "../../src/ui/page-components.js";
import { modifierPropWords, modifierWords, propWords } from "../../src/ui/prop-words.js";
import type { ComponentInfo } from "../../src/worker/describe-components.js";

/** The page's component table from the worker's description, as the Preview publishes it. */
const setPageComponentInfo = (info: Record<string, ComponentInfo> | null) =>
  setPageComponents(info ? componentTable(info) : null);

afterEach(() => {
  setLocale("en", null);
  setPageComponents(null);
});

describe("the shared key builder", () => {
  it("names every word of the built-ins the generated areas hold", () => {
    const keys: string[] = [];
    const walk = (of: Parameters<typeof propWordKey>[0], path: string[], d: PropDef) => {
      if (d.meta.title) keys.push(propWordKey(of, path, "title"));
      if (d.meta.description) keys.push(propWordKey(of, path, "description"));
      const shape = d.kind === "list" ? d.item?.shape : d.shape;
      const base = d.kind === "list" ? [...path, LIST_ITEM] : path;
      for (const [k, sub] of Object.entries(shape ?? {})) walk(of, [...base, k], sub);
    };
    for (const c of BUILTIN_COMPONENTS.values())
      for (const [k, d] of Object.entries(c.props)) walk({ component: c.name }, [k], d);
    for (const m of BUILTIN_MODIFIERS.values()) {
      keys.push(modifierSummaryKey(m.type));
      for (const [k, d] of Object.entries(m.props)) walk({ modifier: m.type }, [k], d);
    }
    expect(keys.sort()).toEqual(
      [...Object.keys(engineComponents), ...Object.keys(engineModifiers)].sort(),
    );
  });

  it("builds paths of nested fields and list items", () => {
    expect(propWordKey({ component: "Chart" }, ["bars", LIST_ITEM, "value"], "title")).toBe(
      "components.Chart.bars.item.value.title",
    );
    expect(propWordKey({ modifier: "Shadow" }, ["color"], "description")).toBe(
      "modifiers.Shadow.color.description",
    );
  });
});

const project = (props: ComponentInfo["props"]): ComponentInfo => ({ source: "project", props });

describe("propWords", () => {
  it("a built-in's prop: its strings in the current language, with its unit", () => {
    expect(propWords("Rect", ["w"])).toEqual({
      title: "Width",
      description: "The rectangle grows from the frame's center, as much left as right.",
      unit: "pixels",
    });
    setLocale("en-GB", { "components.Rect.w.title": "Breadth" });
    expect(propWords("Rect", ["w"]).title).toBe("Breadth");
    // a key the language lacks: English
    expect(propWords("Rect", ["w"]).description).toBe(
      "The rectangle grows from the frame's center, as much left as right.",
    );
  });

  it("a built-in the page's table says is built in reads the same", () => {
    setPageComponentInfo({ Rect: { source: "builtin", props: {} } });
    expect(propWords("Rect", ["w"]).title).toBe("Width");
  });

  it("a project component's words are the user's own, never a built-in's key", () => {
    setPageComponentInfo({
      Chart: project({
        bars: {
          kind: "list",
          default: [],
          animatable: false,
          item: {
            kind: "object",
            default: {},
            animatable: false,
            shape: {
              value: {
                kind: "number",
                title: "Value",
                unit: "pixels",
                default: 0,
                animatable: true,
              },
            },
          },
        },
      }),
    });
    expect(propWords("Chart", ["bars", LIST_ITEM, "value"])).toEqual({
      title: "Value",
      unit: "pixels",
    });
  });

  it("a project component named like a built-in reads as the built-in, as edits are checked", () => {
    // the operations check a built-in's name against the built-in (main can't build components),
    // so the Inspector shows what an edit accepts, before and after the worker describes them
    expect(propWords("Rect", ["w"]).title).toBe("Width");
    setPageComponentInfo({
      Rect: project({
        w: { kind: "number", title: "Breite", description: "Meine.", default: 1, animatable: true },
      }),
    });
    setLocale("en-GB", { "components.Rect.w.title": "Breadth" });
    expect(propWords("Rect", ["w"])).toEqual({
      title: "Breadth",
      description: "The rectangle grows from the frame's center, as much left as right.",
      unit: "pixels",
    });
  });

  it("a project component before the worker described it: the prop's name", () => {
    expect(propWords("Clock", ["hand"])).toEqual({ title: "hand", fallback: true });
  });

  it("falls back to the prop's name: no words, an unknown prop, an unknown component", () => {
    setPageComponentInfo({
      Plain: project({ speed: { kind: "number", default: 1, animatable: false } }),
    });
    expect(propWords("Plain", ["speed"])).toEqual({ title: "speed", fallback: true });
    expect(propWords("Rect", ["nope"])).toEqual({ title: "nope", fallback: true });
    expect(propWords("Nobody", ["a", "b"])).toEqual({ title: "b", fallback: true });
    expect(propWords("Plain", ["points", LIST_ITEM, "x"])).toEqual({ title: "x", fallback: true });
  });

  it("never walks into an object's own members (__proto__, constructor)", () => {
    expect(propWords("Rect", ["constructor"])).toEqual({ title: "constructor", fallback: true });
    expect(propWords("constructor", ["__proto__"])).toEqual({ title: "__proto__", fallback: true });
  });
});

describe("modifierWords and modifierPropWords", () => {
  it("a built-in modifier: its type as the title and its summary, translated", () => {
    expect(modifierWords("Shadow")).toEqual({
      title: "Shadow",
      description: engineModifiers["modifiers.Shadow.summary"].text,
    });
    setLocale("en-GB", { "modifiers.Shadow.summary": "A shade." });
    expect(modifierWords("Shadow").description).toBe("A shade.");
    expect(modifierPropWords("Shadow", ["blur"]).title).toBe(
      engineModifiers["modifiers.Shadow.blur.title"].text,
    );
  });

  it("an unknown modifier: its type, and the prop's name", () => {
    expect(modifierWords("Glow")).toEqual({ title: "Glow", fallback: true });
    expect(modifierPropWords("Glow", ["size"])).toEqual({ title: "size", fallback: true });
  });
});
