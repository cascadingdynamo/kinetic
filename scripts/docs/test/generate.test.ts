import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  getOperation,
  type Operation,
  operationTypes,
  publicOperationTypes,
  runAbout,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { FACT_NAMES, FACT_PROFILES } from "../../../apps/desktop/src/shared/machine-facts.ts";
import { CORE_SETTINGS } from "../../../apps/desktop/src/shared/settings/core.ts";
import { defineSetting } from "../../../apps/desktop/src/shared/settings/define.ts";
import { en, type StringKey } from "../../../apps/desktop/src/shared/strings/index.ts";
import {
  checkGenerated,
  generators,
  HEADER,
  machineFactsMarkdown,
  writeGenerated,
} from "../generate.ts";
import { operationsMarkdown } from "../operations-doc.ts";
import { tempRepo } from "./helpers.ts";

const gen = [{ out: "docs/generated/fake.md", generate: async () => "# Fake\n" }];

describe("generated docs", () => {
  it("passes after gen and fails after a hand edit", async () => {
    const root = tempRepo({ "docs/generated/.gitkeep": "" });
    expect((await checkGenerated(root, gen)).length).toBeGreaterThan(0);
    await writeGenerated(root, gen);
    const file = join(root, "docs/generated/fake.md");
    expect(readFileSync(file, "utf8").startsWith(HEADER)).toBe(true);
    expect(await checkGenerated(root, gen)).toEqual([]);
    writeFileSync(file, `${readFileSync(file, "utf8")}hand edit\n`);
    const f = await checkGenerated(root, gen);
    expect(f).toHaveLength(1);
    expect(f[0]?.file).toBe("docs/generated/fake.md");
  });

  it("flags generated files that no generator owns", async () => {
    const root = tempRepo({});
    mkdirSync(join(root, "docs/generated"), { recursive: true });
    writeFileSync(join(root, "docs/generated/stray.md"), "x");
    expect(await checkGenerated(root, [])).toHaveLength(1);
  });
});

describe("generated docs line endings", () => {
  it("passes the check on a CRLF checkout of an up-to-date file", async () => {
    const root = tempRepo({});
    await writeGenerated(root, gen);
    const file = join(root, "docs/generated/fake.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(/\n/g, "\r\n"));
    expect(await checkGenerated(root, gen)).toEqual([]);
  });
});

describe("generated settings doc", () => {
  const settingsGen = () => {
    const g = generators.find((x) => x.out === "docs/generated/settings.md");
    if (!g) throw new Error("no generator for docs/generated/settings.md");
    return g;
  };

  it("has a row for every core setting, with its English title", async () => {
    const text = await settingsGen().generate();
    for (const def of CORE_SETTINGS) {
      const row = text.split("\n").find((l) => l.includes(`| \`${def.id}\` |`));
      expect(row, def.id).toBeDefined();
      expect(row).toContain(`| ${en[def.title as StringKey].text} |`);
    }
  });

  it("shows the editor command as machine scope, agent blocked", async () => {
    const text = await settingsGen().generate();
    const row = text.split("\n").find((l) => l.includes("`kinetic.editing.editorCommand`"));
    const cells = row?.split("|").map((c) => c.trim());
    expect(cells).toContain("machine");
    expect(cells?.at(-2)).toBe("blocked");
  });

  it("shows a % setting times 100 and the language options as the locale files", async () => {
    const text = await settingsGen().generate();
    const ui = text.split("\n").find((l) => l.includes("`kinetic.appearance.uiScale`"));
    expect(ui).toContain("80%–200%");
    expect(ui).toContain("| 100% |");
    const lang = text.split("\n").find((l) => l.includes("`kinetic.appearance.language`"));
    expect(lang).toContain("the locale files present (English)");
    expect(lang).toContain("| English (US) (`en`) |");
  });

  it("lists Palette Rows: 6–14 whole rows, 8 by default, live", async () => {
    const text = await settingsGen().generate();
    const row = text.split("\n").find((l) => l.includes("`kinetic.appearance.paletteRows`"));
    expect(row).toBe(
      "| Palette Rows | `kinetic.appearance.paletteRows` | user | number, 6–14, step 1 | 8 | live |  | allowed |",
    );
  });

  it("puts App tab sections before Project tab sections", async () => {
    const text = await settingsGen().generate();
    const appearance = text.indexOf("## Appearance");
    const output = text.indexOf("## Output");
    const video = text.indexOf("## Video (Project tab)");
    expect(appearance).toBeGreaterThan(-1);
    expect(output).toBeGreaterThan(appearance);
    expect(video).toBeGreaterThan(output);
  });

  it("fails the check when a setting is added without regenerating", async () => {
    const root = tempRepo({});
    const gens = [settingsGen()];
    await writeGenerated(root, gens);
    expect(await checkGenerated(root, gens)).toEqual([]);
    CORE_SETTINGS.push(
      defineSetting({
        id: "kinetic.output.extraForTest",
        section: "output",
        scope: "user",
        kind: { type: "boolean" },
        default: false,
        title: "settings.output.runsKept.title",
        since: "0.7.0",
      }),
    );
    try {
      const f = await checkGenerated(root, gens);
      expect(f).toHaveLength(1);
      expect(f[0]?.problem).toMatch(/out of date/);
    } finally {
      CORE_SETTINGS.pop();
    }
  });
});

describe("machine facts doc", () => {
  it("is registered", () => {
    expect(generators.map((g) => g.out)).toContain("docs/generated/machine-facts.md");
  });

  it("lists every fact with its values, and every profile", () => {
    const md = machineFactsMarkdown();
    for (const name of FACT_NAMES) expect(md).toContain(`\`${name}\``);
    for (const p of Object.keys(FACT_PROFILES)) expect(md).toContain(`| ${p} |`);
    expect(md).toContain("| windows | `os:windows` | `install:installer` | `sandbox:on` |");
  });

  it("lists what differs by machine, with where each shows", () => {
    expect(machineFactsMarkdown()).toContain("Nothing declares `requires` yet");
    const md = machineFactsMarkdown([
      { kind: "Command", id: "help.sandboxGuide", requires: ["sandbox:off"] },
    ]);
    expect(md).toContain("| Command | `help.sandboxGuide` | `sandbox:off` | ubuntu-based |");
    expect(md).not.toContain("Nothing declares");
  });
});

describe("operations.md", () => {
  it("is registered", () => {
    expect(generators.map((g) => g.out)).toContain("docs/generated/operations.md");
  });

  it("lists every public operation with its fields, an example and its real refusal reasons", () => {
    const text = operationsMarkdown();
    for (const type of publicOperationTypes()) {
      const op = getOperation(type) as Operation<unknown>;
      const at = text.indexOf(`\n## ${type}\n`);
      expect(at, type).toBeGreaterThan(-1);
      const next = text.indexOf("\n## ", at + 1);
      const section = text.slice(at, next < 0 ? undefined : next);
      for (const field of Object.keys(op.about?.fields ?? {}))
        expect(section, `${type}.${field}`).toContain(`| \`${field}\` |`);
      expect(section).toContain(JSON.stringify({ type, payload: op.about?.example }));
      for (const r of runAbout(op).refusals) expect(section).toContain(`\`${r.reason}\``);
    }
  });

  it("prints a whole number's real bounds only, never the safe-integer limit", () => {
    const text = operationsMarkdown();
    expect(text).not.toMatch(/9007199254740991/);
    // moveClips's by and tracks take any whole number (negative too)
    const at = text.indexOf("\n## moveClips\n");
    const section = text.slice(at, text.indexOf("\n## ", at + 1));
    expect(section).toContain("| `by` | whole number | no |");
    expect(section).toContain("| `indexes` | list of whole number 0 or more | no |");
  });

  it("never documents an internal operation, but names them as refused", () => {
    const text = operationsMarkdown();
    for (const type of operationTypes().filter((t) => !publicOperationTypes().includes(t))) {
      expect(text).not.toContain(`\n## ${type}\n`);
      expect(text).toContain(`\`${type}\``);
    }
  });
});

describe("components doc", () => {
  const doc = () => {
    const g = generators.find((x) => x.out === "docs/generated/components.md");
    if (!g) throw new Error("components.md has no generator");
    return g.generate();
  };

  it("prints each prop's title, unit and description, and each modifier's summary", async () => {
    const md = await doc();
    expect(md).toContain(
      "| radius | Corner Radius | number | pixels | `0` | min 0 | yes | How round the corners are; 0 keeps them square. |",
    );
    expect(md).toContain(
      "| lineHeight | Line Height | number | multiplier | `1.2` | min 0.5 | yes | The space from one line to the next, as a multiple of the size. |",
    );
    expect(md).toContain('| fill | Fill | color | - | `"#ffffff"` | - | yes |');
    expect(md).toContain("## Shadow\n\nAdds a drop shadow behind everything the clip draws.\n");
  });
});

describe("the built-in words strings areas (generated from the engine)", () => {
  const area = (out: string) => {
    const g = generators.find((x) => x.out === out);
    if (!g) throw new Error(`${out} has no generator`);
    return g;
  };
  const COMPONENTS = "apps/desktop/src/shared/strings/en/engine-components.ts";
  const MODIFIERS = "apps/desktop/src/shared/strings/en/engine-modifiers.ts";

  it("are registered, each with a code comment header (not the Markdown one)", async () => {
    const root = tempRepo({ "docs/generated/.gitkeep": "" });
    await writeGenerated(root, [area(COMPONENTS)]);
    const text = readFileSync(join(root, COMPONENTS), "utf8");
    expect(text.startsWith("// GENERATED by npm run docs:gen — do not edit\n")).toBe(true);
    expect(text).toContain("export const engineComponents = {");
    expect(text).toContain("} as const satisfies Record<string, StringEntry>;");
  });

  it("hold a label and a tooltip per built-in prop, and a description per modifier summary", () => {
    const e = en as Record<string, { text: string; slot: string } | undefined>;
    expect(e["components.Rect.radius.title"]).toMatchObject({
      text: "Corner Radius",
      slot: "label",
    });
    expect(e["components.Rect.radius.description"]).toMatchObject({
      text: "How round the corners are; 0 keeps them square.",
      slot: "tooltip",
    });
    expect(e["modifiers.Shadow.summary"]).toMatchObject({
      text: "Adds a drop shadow behind everything the clip draws.",
      slot: "description",
    });
    expect(e["modifiers.Blur.radius.title"]).toMatchObject({ text: "Radius", slot: "label" });
  });
});
