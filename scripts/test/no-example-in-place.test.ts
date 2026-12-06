/**
 * Tests never open the repo's example project in place (Task 21 review): the app writes
 * `.kinetic/` (snapshots, local prefs) into what it opens and upgrades project.json on a change,
 * which changes the repo and leaks one test's state into the next. Every test reaches the example
 * through apps/desktop/test/helpers/example.ts: `copyExample()` for anything that opens or
 * writes, `EXAMPLE_SOURCE` only for read-only reads (a CLI validate, a golden render). This scan
 * refuses a path to `examples/` built by hand, a copy made without the helper, and the source
 * handed to the app.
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
];

/** Each line of `text` that breaks a rule, as `line: why`. */
function exampleMisuses(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    for (const r of RULES) if (r.re.test(line)) out.push(`${i + 1}: ${r.why}`);
  });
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
  });

  it("no test file breaks it", () => {
    const found = files(TESTS)
      .map((f) => relative(ROOT, f).split("\\").join("/"))
      .filter((f) => f !== HELPER)
      .flatMap((f) => exampleMisuses(readFileSync(join(ROOT, f), "utf8")).map((m) => `${f}:${m}`));
    expect(found).toEqual([]);
  });
});
