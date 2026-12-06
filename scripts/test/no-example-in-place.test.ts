/**
 * Tests never open the repo's example project in place (Task 21 review): the app writes
 * `.kinetic/` (snapshots, local prefs) into what it opens and upgrades project.json on a change,
 * which changes the repo and leaks one test's state into the next. Every test reaches the example
 * through apps/desktop/test/helpers/example.ts: `copyExample()` for anything that opens or
 * writes, `EXAMPLE_SOURCE` only for read-only reads (a CLI validate, a golden render). This scan
 * refuses a path to `examples/` built by hand, a copy made without the helper, the source handed
 * to the app, and the source handed to a writer outside the app: the `apply` command (its call
 * may span lines), `applyCalls` / `applyProjectBatch` / `applyProjectOperation`, and the writers
 * of `.kinetic/`: `ProjectSnapshots`, `withWriteLock` and `ProjectLocalPrefs`. A test may
 * name the source `example` for short, and nothing else, so the scan can follow it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TESTS = join(ROOT, "apps", "desktop", "test");
const HELPER = "apps/desktop/test/helpers/example.ts";

const RULES: { re: RegExp; why: string }[] = [
  { re: /["'`]examples["'`]|["'`/]examples\/hello-short/, why: "a path to examples/ by hand" },
  { re: /cpSync\(\s*(EXAMPLE_\w+|example)\b/, why: "a copy without copyExample (keeps .kinetic)" },
  { re: /folder:\s*EXAMPLE_SOURCE|open\([^)]*EXAMPLE_SOURCE/, why: "the app opens the source" },
  {
    re: /(?:const|let|var)\s+(?!example\b)\w+\s*=\s*EXAMPLE_SOURCE\b/,
    why: "an alias the scan can't follow (call it `example`)",
  },
];

/** The source (or its alias `example`) handed to a writer: over the whole text, as a call's
    arguments may span lines. */
const WRITERS: { re: RegExp; why: string }[] = [
  {
    re: /["'`]apply["'`]\s*,\s*(?:EXAMPLE_SOURCE|example)\b/g,
    why: "`kinetic apply` writes into the source",
  },
  {
    re: /\b(?:applyCalls|applyProjectBatch|applyProjectOperation)\(\s*(?:EXAMPLE_SOURCE|example)\b/g,
    why: "a project writer writes into the source",
  },
  {
    re: /\b(?:new\s+ProjectSnapshots\(|withWriteLock\(|ProjectLocalPrefs\.load\()\s*(?:EXAMPLE_SOURCE|example)\b/g,
    why: "a .kinetic writer (snapshots, the write lock, local prefs) writes into the source",
  },
];

/** Each line of `text` that breaks a rule, as `line: why`. */
function exampleMisuses(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    for (const r of RULES) if (r.re.test(line)) out.push(`${i + 1}: ${r.why}`);
  });
  for (const r of WRITERS)
    for (const m of text.matchAll(r.re))
      out.push(`${text.slice(0, m.index).split("\n").length}: ${r.why}`);
  return out;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : [],
  );
}

describe("tests reach the example only through its helper", () => {
  it("the scan catches each way around it", () => {
    expect(exampleMisuses('const d = join(root, "examples", "hello-short");')).toHaveLength(1);
    expect(
      exampleMisuses('const p = "../../../../examples/hello-short/project.json";'),
    ).toHaveLength(1);
    expect(exampleMisuses("cpSync(EXAMPLE_PROJECT, proj, { recursive: true });")).toHaveLength(1);
    expect(exampleMisuses("launchApp({ folder: EXAMPLE_SOURCE })")).toHaveLength(1);
    expect(exampleMisuses("copyExample(proj); launchApp({ folder: EXAMPLE_PROJECT })")).toEqual([]);
    // the CLI's writer, its arguments on lines of their own, and the project writers
    expect(exampleMisuses('await cli(\n  "apply",\n  example,\n  batch)')).toEqual([
      "2: `kinetic apply` writes into the source",
    ]);
    expect(exampleMisuses('cli("apply", EXAMPLE_SOURCE, b)')).toHaveLength(1);
    expect(exampleMisuses("await applyCalls(EXAMPLE_SOURCE, calls, ctx)")).toHaveLength(1);
    expect(exampleMisuses("applyProjectBatch(\n  example, calls)")).toHaveLength(1);
    // the writers of .kinetic: snapshots, the write lock, local prefs
    expect(exampleMisuses("new ProjectSnapshots(EXAMPLE_SOURCE, { io })")).toHaveLength(1);
    expect(exampleMisuses("await withWriteLock(\n  example, fn)")).toHaveLength(1);
    expect(exampleMisuses("await ProjectLocalPrefs.load(example)")).toHaveLength(1);
    expect(exampleMisuses("await ProjectLocalPrefs.load(dir)")).toEqual([]);
    // an alias the scan couldn't follow; `example` it can
    expect(exampleMisuses("const src = EXAMPLE_SOURCE;")).toHaveLength(1);
    expect(exampleMisuses("const example = EXAMPLE_SOURCE;")).toEqual([]);
    // reads stay allowed
    expect(exampleMisuses('cli("validate", example, "--json")')).toEqual([]);
    expect(exampleMisuses('cli("apply", dir, batch)')).toEqual([]);
  });

  it("no test file breaks it", () => {
    const found = files(TESTS)
      .map((f) => relative(ROOT, f).split("\\").join("/"))
      .filter((f) => f !== HELPER)
      .flatMap((f) => exampleMisuses(readFileSync(join(ROOT, f), "utf8")).map((m) => `${f}:${m}`));
    expect(found).toEqual([]);
  });
});
