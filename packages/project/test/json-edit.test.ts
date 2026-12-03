/**
 * The minimal JSON edit: Kinetic writes one member of a hand-written project.json and leaves every
 * other byte as the user wrote it (indent, line endings, key order, spacing, BOM, final newline).
 */
import { describe, expect, it } from "vitest";
import { setTopLevelMember } from "../src/index.js";

function ok(r: { text: string } | { problem: string }): string {
  if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
  return r.text;
}

function problem(r: { text: string } | { problem: string }): string {
  if (!("problem" in r)) throw new Error(`expected a problem, got: ${r.text}`);
  return r.problem;
}

/** `after` is `before` with one run of characters inserted; returns that run. */
function inserted(before: string, after: string): string {
  let a = 0;
  while (a < before.length && before[a] === after[a]) a++;
  let b = 0;
  while (b < before.length - a && before[before.length - 1 - b] === after[after.length - 1 - b])
    b++;
  expect(after.slice(0, a) + after.slice(after.length - b)).toBe(before);
  return after.slice(a, after.length - b);
}

const body = {
  schemaVersion: 1,
  settings: { width: 1920, height: 1080, fps: 30, durationFrames: 450, background: "#000000" },
  assets: [],
  tracks: [{ id: "t1", name: "Main", kind: "visual", clips: [] }],
};

const styles: Record<string, string> = {
  "2-space LF": `${JSON.stringify(body, null, 2)}\n`,
  "4-space LF": `${JSON.stringify(body, null, 4)}\n`,
  tabs: `${JSON.stringify(body, null, "\t")}\n`,
  "CRLF 2-space": `${JSON.stringify(body, null, 2).replaceAll("\n", "\r\n")}\r\n`,
  "BOM, no final newline": `﻿${JSON.stringify(body, null, 2)}`,
  "one line": JSON.stringify(body),
  "odd spacing": '{ "schemaVersion" : 1 ,\n  "settings":{"width":1},\n\n  "tracks" :[ ]   }\n\n',
};

describe("setTopLevelMember", () => {
  for (const [name, original] of Object.entries(styles)) {
    it(`adds, changes and removes a member and keeps every other byte (${name})`, () => {
      const added = ok(setTopLevelMember(original, "prefs", { "acme.a.b": true }));
      expect(JSON.parse(added.replace(/^﻿/, "")).prefs).toEqual({ "acme.a.b": true });
      const member = inserted(original, added);
      expect(member.startsWith(",")).toBe(true);

      const changed = ok(setTopLevelMember(added, "prefs", { "acme.a.b": false, "acme.a.c": [1] }));
      expect(JSON.parse(changed.replace(/^﻿/, "")).prefs).toEqual({
        "acme.a.b": false,
        "acme.a.c": [1],
      });
      // the text before and after the member is still the original's
      const at = added.indexOf(member);
      expect(changed.startsWith(added.slice(0, at))).toBe(true);
      expect(changed.endsWith(added.slice(at + member.length))).toBe(true);

      const removed = ok(setTopLevelMember(changed, "prefs", undefined));
      expect(removed).toBe(original);
    });
  }

  it("prints the new member in the file's own indent and line ending", () => {
    const crlf = styles["CRLF 2-space"] as string;
    const added = ok(setTopLevelMember(crlf, "prefs", { "acme.a.b": { x: 1 } }));
    expect(inserted(crlf, added)).toBe(
      ',\r\n  "prefs": {\r\n    "acme.a.b": {\r\n      "x": 1\r\n    }\r\n  }',
    );
    expect(added.replaceAll("\r\n", "").includes("\n")).toBe(false);

    const tabs = styles.tabs as string;
    expect(inserted(tabs, ok(setTopLevelMember(tabs, "prefs", { "acme.a.b": [1, 2] })))).toBe(
      ',\n\t"prefs": {\n\t\t"acme.a.b": [\n\t\t\t1,\n\t\t\t2\n\t\t]\n\t}',
    );

    const line = styles["one line"] as string;
    expect(inserted(line, ok(setTopLevelMember(line, "prefs", { "acme.a.b": [1] })))).toBe(
      ',"prefs":{"acme.a.b":[1]}',
    );

    const odd = styles["odd spacing"] as string;
    expect(inserted(odd, ok(setTopLevelMember(odd, "prefs", {})))).toBe(',\n  "prefs" :{}');
  });

  it("changes a member in place, keeping its key and the spacing around it", () => {
    const text = '{\n  "a": 1,\n  "prefs" :  {"x":1},\n  "z": 2\n}\n';
    expect(ok(setTopLevelMember(text, "prefs", 5))).toBe(
      '{\n  "a": 1,\n  "prefs" :  5,\n  "z": 2\n}\n',
    );
  });

  it("removes a first, middle or last member with its own comma", () => {
    const text = '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n';
    expect(ok(setTopLevelMember(text, "a", undefined))).toBe('{\n  "b": 2,\n  "c": 3\n}\n');
    expect(ok(setTopLevelMember(text, "b", undefined))).toBe('{\n  "a": 1,\n  "c": 3\n}\n');
    expect(ok(setTopLevelMember(text, "c", undefined))).toBe('{\n  "a": 1,\n  "b": 2\n}\n');
    expect(ok(setTopLevelMember('{"a":1}', "a", undefined))).toBe("{}");
  });

  it("adds to an empty object and takes it out again", () => {
    expect(ok(setTopLevelMember("{}", "a", 1))).toBe('{"a": 1}');
    expect(ok(setTopLevelMember(ok(setTopLevelMember("{}", "a", 1)), "a", undefined))).toBe("{}");
    expect(ok(setTopLevelMember("{\n}\n", "a", [1]))).toBe('{\n  "a": [\n    1\n  ]\n}\n');
  });

  it("leaves the text alone when removing a member that isn't there", () => {
    const text = styles["4-space LF"] as string;
    expect(ok(setTopLevelMember(text, "prefs", undefined))).toBe(text);
  });

  it("finds a key written with escapes", () => {
    const text = '{"pr\\u0065fs": 1, "b": 2}';
    expect(ok(setTopLevelMember(text, "prefs", 3))).toBe('{"pr\\u0065fs": 3, "b": 2}');
  });

  it("is not fooled by braces, quotes and commas inside strings", () => {
    const text = '{\n  "a": "}\\"{,[",\n  "b": {"c": "\\\\"},\n  "d": [{"e": "]"}]\n}\n';
    const added = ok(setTopLevelMember(text, "prefs", { "acme.a.b": "}{" }));
    expect(inserted(text, added)).toBe(',\n  "prefs": {\n    "acme.a.b": "}{"\n  }');
    expect(ok(setTopLevelMember(added, "prefs", undefined))).toBe(text);
  });

  it("refuses a file with a top-level key twice", () => {
    expect(problem(setTopLevelMember('{"prefs": {}, "a": 1, "prefs": {}}', "prefs", 1))).toMatch(
      /twice/,
    );
    expect(problem(setTopLevelMember('{"a": 1, "a": 2}', "prefs", 1))).toMatch(/twice/);
  });

  it("refuses text that is not one JSON object", () => {
    for (const text of [
      "[]",
      "null",
      "1",
      '"x"',
      "",
      "{",
      '{"a": 1,}',
      '{"a": 1} // note',
      "{} {}",
    ])
      expect(problem(setTopLevelMember(text, "prefs", 1))).toBeTruthy();
  });

  it("refuses a value that is not plain JSON", () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, new Date(0), { a: undefined }, -0])
      expect(problem(setTopLevelMember("{}", "prefs", v))).toBeTruthy();
  });

  it("keeps an own __proto__ key as data", () => {
    const text = '{"__proto__": {"x": 1}, "a": 1}';
    const out = ok(setTopLevelMember(text, "prefs", JSON.parse('{"__proto__": 2}')));
    expect(out).toBe('{"__proto__": {"x": 1}, "a": 1, "prefs": {"__proto__": 2}}');
    expect(ok(setTopLevelMember(out, "__proto__", 3))).toBe(
      '{"__proto__": 3, "a": 1, "prefs": {"__proto__": 2}}',
    );
  });

  it("handles a large file and deep nesting outside the member", () => {
    const clips = Array.from({ length: 40000 }, (_, i) => ({
      id: `c${i}`,
      component: "Box",
      from: i * 10,
      duration: 10,
      props: { label: `say "hi" {${i}}`, size: i },
    }));
    const big = `${JSON.stringify({ ...body, tracks: [{ id: "t", name: "T", kind: "visual", clips }] }, null, 2)}\n`;
    expect(big.length).toBeGreaterThan(5_000_000);
    const added = ok(setTopLevelMember(big, "prefs", { "acme.a.b": 1 }));
    expect(inserted(big, added)).toBe(',\n  "prefs": {\n    "acme.a.b": 1\n  }');

    const deep = `{"a": ${"[".repeat(5000)}${"]".repeat(5000)}, "b": 1}`;
    expect(ok(setTopLevelMember(deep, "b", 2))).toBe(deep.replace('"b": 1', '"b": 2'));
  });
});
