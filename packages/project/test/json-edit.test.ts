/**
 * The minimal JSON edit: Kinetic writes one member of a hand-written project.json and leaves every
 * other byte as the user wrote it (indent, line endings, key order, spacing, BOM, final newline).
 */
import { describe, expect, it } from "vitest";
import { setTopLevelMember } from "../src/index.js";
import {
  insertElementAt,
  removeElementAt,
  replaceElementAt,
  setMemberAt,
} from "../src/json-edit.js";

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
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, new Date(0), { a: undefined }])
      expect(problem(setTopLevelMember("{}", "prefs", v))).toBeTruthy();
  });

  it("writes -0 as -0, which reads back as -0 (#264)", () => {
    const out = ok(setTopLevelMember("{}", "prefs", { a: [-0] }));
    expect(out).toBe('{"prefs": {"a": [-0]}}');
    expect(Object.is(JSON.parse(out).prefs.a[0], -0)).toBe(true);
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

describe("array edits: insertElementAt, removeElementAt, replaceElementAt", () => {
  const track = (id: string) => ({ id, name: id.toUpperCase(), kind: "visual", clips: [] });
  const withTracks = (ids: string[]) => ({ ...body, tracks: ids.map(track) });
  /** Each regular layout, as a function of the document (the result must be the same layout). */
  const layouts: Record<string, (d: object) => string> = {
    "2-space LF": (d) => `${JSON.stringify(d, null, 2)}\n`,
    "4-space LF": (d) => `${JSON.stringify(d, null, 4)}\n`,
    tabs: (d) => `${JSON.stringify(d, null, "\t")}\n`,
    "CRLF 2-space": (d) => `${JSON.stringify(d, null, 2).replaceAll("\n", "\r\n")}\r\n`,
    "BOM, no final newline": (d) => `\uFEFF${JSON.stringify(d, null, 2)}`,
    "one line": (d) => JSON.stringify(d),
  };

  for (const [name, write] of Object.entries(layouts)) {
    it(`inserts first, in the middle and last, in the file's own layout (${name})`, () => {
      const start = write(withTracks(["a", "c"]));
      expect(ok(insertElementAt(start, ["tracks"], 0, track("z")))).toBe(
        write(withTracks(["z", "a", "c"])),
      );
      expect(ok(insertElementAt(start, ["tracks"], 1, track("b")))).toBe(
        write(withTracks(["a", "b", "c"])),
      );
      expect(ok(insertElementAt(start, ["tracks"], 2, track("d")))).toBe(
        write(withTracks(["a", "c", "d"])),
      );
    });

    it(`inserts into an empty array and next to a single item (${name})`, () => {
      expect(ok(insertElementAt(write(withTracks([])), ["tracks"], 0, track("a")))).toBe(
        write(withTracks(["a"])),
      );
      expect(ok(insertElementAt(write(withTracks(["a"])), ["tracks"], 1, track("b")))).toBe(
        write(withTracks(["a", "b"])),
      );
      expect(ok(insertElementAt(write(withTracks(["b"])), ["tracks"], 0, track("a")))).toBe(
        write(withTracks(["a", "b"])),
      );
    });

    it(`removes the first, a middle and the last item, and the only one (${name})`, () => {
      const start = write(withTracks(["a", "b", "c"]));
      expect(ok(removeElementAt(start, ["tracks"], 0))).toBe(write(withTracks(["b", "c"])));
      expect(ok(removeElementAt(start, ["tracks"], 1))).toBe(write(withTracks(["a", "c"])));
      expect(ok(removeElementAt(start, ["tracks"], 2))).toBe(write(withTracks(["a", "b"])));
      expect(ok(removeElementAt(write(withTracks(["a"])), ["tracks"], 0))).toBe(
        write(withTracks([])),
      );
    });

    it(`replaces an item in its own layout, and edits a member inside an item (${name})`, () => {
      const start = write(withTracks(["a", "b"]));
      const b2 = { ...track("b"), name: "Other", locked: true };
      expect(ok(replaceElementAt(start, ["tracks"], 1, b2))).toBe(
        write({ ...body, tracks: [track("a"), b2] }),
      );
      expect(ok(setMemberAt(start, ["tracks", 0, "name"], "Renamed"))).toBe(
        write({ ...body, tracks: [{ ...track("a"), name: "Renamed" }, track("b")] }),
      );
    });
  }

  it("prints a new item on one line like its one-line neighbours, with their spacing", () => {
    const text =
      '{\n  "assets": [\n    { "id": "a", "path": "a.png" },\n    { "id": "b", "path": "b.png" }\n  ]\n}\n';
    const out = ok(insertElementAt(text, ["assets"], 2, { id: "c", path: "c.png" }));
    expect(inserted(text, out)).toBe(',\n    { "id": "c", "path": "c.png" }');
    expect(ok(insertElementAt(text, ["assets"], 0, { id: "z", path: "z.png" }))).toBe(
      '{\n  "assets": [\n    { "id": "z", "path": "z.png" },\n    { "id": "a", "path": "a.png" },\n    { "id": "b", "path": "b.png" }\n  ]\n}\n',
    );
  });

  it("keeps a one-line value on one line when it is replaced", () => {
    const text = '{\n  "settings": { "width": 1, "height": 2 },\n  "x": 1\n}\n';
    expect(ok(setMemberAt(text, ["settings"], { height: 2, width: 3 }))).toBe(
      '{\n  "settings": { "height": 2, "width": 3 },\n  "x": 1\n}\n',
    );
  });

  it("removes an item and puts it back as the same bytes in a hand-spaced array", () => {
    const text = '{"xs": [ 1 ,  2 ,  3 ]}';
    const out = ok(removeElementAt(text, ["xs"], 1));
    expect(out).toBe('{"xs": [ 1 ,  3 ]}');
    expect(ok(insertElementAt(out, ["xs"], 1, 2))).toBe(text);
  });

  it("refuses a place that isn't there", () => {
    const text = '{"xs": [1], "o": {}}';
    expect(problem(insertElementAt(text, ["xs"], 3, 1))).toMatch(/No place 3/);
    expect(problem(removeElementAt(text, ["xs"], 1))).toMatch(/No item 1/);
    expect(problem(replaceElementAt(text, ["xs"], 4, 1))).toMatch(/No item 4/);
    expect(problem(insertElementAt(text, ["o"], 0, 1))).toMatch(/No list/);
    expect(problem(insertElementAt(text, ["nope"], 0, 1))).toMatch(/nope/);
    expect(problem(setMemberAt(text, ["xs", 0, "a"], 1))).toMatch(/No object/);
  });

  it("refuses a key written twice in an object on the way to the item", () => {
    expect(problem(setMemberAt('{"xs": [{"a": 1, "a": 2}]}', ["xs", 0, "a"], 3))).toMatch(/twice/);
  });
});
