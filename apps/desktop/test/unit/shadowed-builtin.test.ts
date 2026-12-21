/**
 * A project component named like a built-in (#254): the project's wins wherever a name is looked
 * up (the render draws it), and Live Checks warns that it hides the built-in.
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { componentTable } from "../../src/shared/component-table.js";
import { problemsOf } from "../../src/shared/worker-words.js";
import { valueName } from "../../src/ui/history-names.js";
import { describeComponents } from "../../src/worker/describe-components.js";

const projectRect = {
  source: "project" as const,
  file: "Rect.ts",
  props: { w: { kind: "text", title: "Label", default: "", animatable: false } },
};

const doc = (props: Record<string, unknown>) => ({
  schemaVersion: 3,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 30, background: "#000000" },
  assets: [],
  tracks: [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [{ id: "box", component: "Rect", from: 0, duration: 10, props }],
    },
  ],
});

describe("a project component named like a built-in", () => {
  it("keeps the engine's own definition for a built-in in the table", () => {
    const table = componentTable(describeComponents(BUILTIN_COMPONENTS));
    expect(table.get("Rect")).toBe(BUILTIN_COMPONENTS.get("Rect"));
    expect(componentTable({ Rect: projectRect }).get("Rect")?.props.w?.kind).toBe("text");
  });

  it("is a warning of its own in Live Checks, naming the file", () => {
    const problems = problemsOf(
      [{ form: "replaces-builtin", name: "Rect", file: "Rect.ts" }],
      doc({}),
      { Rect: projectRect },
    );
    const [shadow] = problems.filter((x) => x.code === "shadows-builtin");
    expect(shadow).toMatchObject({ severity: "warning", file: "Rect.ts" });
    expect(String(shadow?.message)).toMatch(/"Rect"/);
  });

  it("checks the clips against the project's props", () => {
    const problems = problemsOf([], doc({ w: "wide" }), { Rect: projectRect });
    expect(problems.filter((x) => x.severity === "error")).toEqual([]);
  });

  it("Live Checks says a built-in's font isn't set, as main's check does", () => {
    const text = {
      ...doc({}),
      tracks: [
        {
          ...doc({}).tracks[0],
          clips: [{ id: "t", component: "Text", from: 0, duration: 10, props: {} }],
        },
      ],
    };
    const problems = problemsOf([], text, describeComponents(BUILTIN_COMPONENTS));
    expect(problems.map((x) => x.code)).toContain("asset-not-set");
  });

  it("names a prop in History by the project's title", () => {
    const components = componentTable({ Rect: projectRect });
    expect(String(valueName(["props", "w"], "box", { doc: doc({}), components }))).toBe("Label");
  });
});
