import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkMessage,
  currentLocale,
  en,
  formatMessage,
  MessageError,
  type StringKey,
  setLocale,
  t,
  userText,
} from "../../src/shared/strings/index.js";

afterEach(() => {
  setLocale("en", null);
  vi.unstubAllGlobals();
});

/** The shipped app's mode: build.mjs defines __KINETIC_STRICT_STRINGS__ false for package builds. */
function shipped(): void {
  vi.stubGlobal("__KINETIC_STRICT_STRINGS__", false);
}

describe("formatMessage: placeholders", () => {
  it("fills a named placeholder", () => {
    expect(formatMessage("Open {name}", { name: "Intro" }, "en")).toBe("Open Intro");
  });

  it("fills the same placeholder twice and allows spaces inside the braces", () => {
    expect(formatMessage("{a} and { a }", { a: "x" }, "en")).toBe("x and x");
  });

  it("throws a MessageError naming a missing placeholder", () => {
    expect(() => formatMessage("Open {name}", {}, "en")).toThrow(MessageError);
    expect(() => formatMessage("Open {name}", {}, "en")).toThrow(/name/);
  });

  it("does not take a placeholder's value from the object prototype", () => {
    expect(() => formatMessage("{constructor}", {}, "en")).toThrow(MessageError);
  });

  it("throws on an unbalanced brace", () => {
    expect(() => formatMessage("Open {name", { name: "x" }, "en")).toThrow(MessageError);
    expect(() => formatMessage("Open name}", {}, "en")).toThrow(MessageError);
    expect(() => formatMessage("Open {}", {}, "en")).toThrow(MessageError);
  });

  it("throws on an argument type it does not support", () => {
    expect(() => formatMessage("{d, date}", { d: 1 }, "en")).toThrow(MessageError);
  });
});

describe("formatMessage: numbers", () => {
  it("formats a number in a plain {n} with the locale's number format", () => {
    expect(formatMessage("{n}", { n: 1234.5 }, "de")).toBe(
      new Intl.NumberFormat("de").format(1234.5),
    );
  });

  it("does not read an empty string as 0", () => {
    expect(() => formatMessage("{n, number}", { n: "" }, "en")).toThrow(MessageError);
  });

  it("treats an undefined value as missing, never as the word undefined", () => {
    const values = { name: undefined } as unknown as Record<string, string>;
    expect(() => formatMessage("Open {name}", values, "en")).toThrow(MessageError);
    vi.stubGlobal("__KINETIC_STRICT_STRINGS__", false);
    expect(formatMessage("Open {name}", values, "en")).toBe("Open {name}");
  });

  it("formats {n, number} with the locale's number format (exemplar E10)", () => {
    const out = formatMessage("Frame {frame, number}, {time}", { frame: 1200, time: "0:50" }, "en");
    expect(out).toBe(`Frame ${new Intl.NumberFormat("en").format(1200)}, 0:50`);
  });

  it("uses the given locale's separators", () => {
    const out = formatMessage("{n, number}", { n: 1234567.5 }, "de");
    expect(out).toBe(new Intl.NumberFormat("de").format(1234567.5));
  });

  it("refuses a non-number value for a number argument", () => {
    expect(() => formatMessage("{n, number}", { n: "many" }, "en")).toThrow(MessageError);
  });
});

describe("formatMessage: plurals", () => {
  const clips = "{count, plural, =0 {No clips} one {# clip} other {# clips}}";

  it("picks =N first, then the plural category", () => {
    expect(formatMessage(clips, { count: 0 }, "en")).toBe("No clips");
    expect(formatMessage(clips, { count: 1 }, "en")).toBe("1 clip");
    expect(formatMessage(clips, { count: 2 }, "en")).toBe("2 clips");
  });

  it("formats # with the locale's number format", () => {
    expect(formatMessage(clips, { count: 1500 }, "en")).toBe(
      `${new Intl.NumberFormat("en").format(1500)} clips`,
    );
  });

  it("takes plural categories from Intl.PluralRules for the locale", () => {
    const pl = "{n, plural, one {# plik} few {# pliki} many {# plików} other {# pliku}}";
    expect(formatMessage(pl, { n: 1 }, "pl")).toBe("1 plik");
    expect(formatMessage(pl, { n: 3 }, "pl")).toBe("3 pliki");
    expect(formatMessage(pl, { n: 5 }, "pl")).toBe("5 plików");
  });

  it("falls back to other when the category has no branch", () => {
    const msg = "{n, plural, one {# item} other {# items}}";
    expect(formatMessage(msg, { n: 3 }, "pl")).toBe("3 items");
  });

  it("formats two plurals side by side (exemplar E27)", () => {
    const msg =
      "{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}";
    expect(formatMessage(msg, { errors: 1, warnings: 2 }, "en")).toBe("1 error, 2 warnings");
  });

  it("fills placeholders inside a branch", () => {
    const msg = "{n, plural, one {# clip in {track}} other {# clips in {track}}}";
    expect(formatMessage(msg, { n: 2, track: "Main" }, "en")).toBe("2 clips in Main");
  });

  it("keeps # as text outside a plural", () => {
    expect(formatMessage("Track #{n}", { n: "2" }, "en")).toBe("Track #2");
  });

  it("requires an other branch", () => {
    expect(() => formatMessage("{n, plural, one {# clip}}", { n: 1 }, "en")).toThrow(MessageError);
  });

  it("refuses a nested plural", () => {
    const msg = "{a, plural, one {{b, plural, one {x} other {y}}} other {z}}";
    expect(() => formatMessage(msg, { a: 1, b: 1 }, "en")).toThrow(MessageError);
  });

  it("refuses a duplicate selector", () => {
    expect(() => formatMessage("{n, plural, one {a} one {b} other {c}}", { n: 1 }, "en")).toThrow(
      MessageError,
    );
  });

  it("refuses a bad selector or a branch without braces", () => {
    expect(() => formatMessage("{n, plural, lots {x} other {y}}", { n: 1 }, "en")).toThrow(
      MessageError,
    );
    expect(() => formatMessage("{n, plural, one x other {y}}", { n: 1 }, "en")).toThrow(
      MessageError,
    );
  });

  it("refuses a non-number value for a plural", () => {
    const msg = "{n, plural, one {# clip} other {# clips}}";
    expect(() => formatMessage(msg, { n: "lots" }, "en")).toThrow(MessageError);
  });
});

describe("formatMessage: apostrophe quoting", () => {
  it("prints a quoted brace as text (exemplar E29)", () => {
    expect(formatMessage("Kinetic fills in '{file}' and '{line}'.", {}, "en")).toBe(
      "Kinetic fills in {file} and {line}.",
    );
  });

  it("keeps a lone apostrophe in text", () => {
    expect(formatMessage("Couldn't open {folder}.", { folder: "Intro" }, "en")).toBe(
      "Couldn't open Intro.",
    );
  });

  it("prints '' as one apostrophe, inside and outside a quote", () => {
    expect(formatMessage("It''s", {}, "en")).toBe("It's");
    expect(formatMessage("'{it''s}'", {}, "en")).toBe("{it's}");
  });

  it("quotes # inside a plural branch", () => {
    const msg = "{n, plural, one {'#'# clip} other {'#'# clips}}";
    expect(formatMessage(msg, { n: 2 }, "en")).toBe("#2 clips");
  });

  it("quotes a closing brace", () => {
    expect(formatMessage("a'}'b", {}, "en")).toBe("a}b");
  });

  it("does not start a quote at '# outside a plural (the next '{ does)", () => {
    expect(formatMessage("Track '#'{n}", { n: 2 }, "en")).toBe("Track '#{n}");
  });

  it("leaves typographic quotes alone", () => {
    expect(formatMessage("Layout “{name}” saved", { name: "Review" }, "en")).toBe(
      "Layout “Review” saved",
    );
  });
});

describe("formatMessage in the shipped app (lenient)", () => {
  it("renders a missing value as its placeholder instead of throwing", () => {
    shipped();
    expect(formatMessage("Open {name}", {}, "en")).toBe("Open {name}");
    expect(formatMessage("{n, plural, one {# clip} other {# clips}}", {}, "en")).toBe("{n}");
  });

  it("renders a non-number value for number or plural as its placeholder", () => {
    shipped();
    expect(formatMessage("Frame {n, number}", { n: "lots" }, "en")).toBe("Frame {n}");
    expect(formatMessage("{n, plural, one {# clip} other {# clips}}", { n: "x" }, "en")).toBe(
      "{n}",
    );
  });

  it("is strict when the build constant is true or absent (tests)", () => {
    expect(() => formatMessage("Open {name}", {}, "en")).toThrow(MessageError);
    vi.stubGlobal("__KINETIC_STRICT_STRINGS__", true);
    expect(() => formatMessage("Open {name}", {}, "en")).toThrow(MessageError);
  });

  it("ignores NODE_ENV, so the user's environment cannot change it", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(() => formatMessage("Open {name}", {}, "en")).toThrow(MessageError);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("checkMessage", () => {
  it("lists the placeholder names, including those in plural branches, once each", () => {
    expect(
      checkMessage("{n, plural, one {# clip in {track}} other {# clips in {track}}} {n, number}")
        .placeholders,
    ).toEqual(["n", "track"]);
  });

  it("gives each placeholder's kinds and each plural's selectors", () => {
    const r = checkMessage(
      "{n, plural, =0 {none} one {# clip in {track}} other {# clips in {track}}} {n, number}",
    );
    expect(r.kinds).toEqual({ n: ["number", "plural"], track: ["arg"] });
    expect(r.plurals).toEqual([{ name: "n", selectors: ["=0", "one", "other"] }]);
  });

  it("does not count quoted braces as placeholders", () => {
    expect(checkMessage("Kinetic fills in '{file}' and '{line}'.").placeholders).toEqual([]);
  });

  it("throws on bad syntax", () => {
    expect(() => checkMessage("Open {folder")).toThrow(MessageError);
  });
});

describe("t and the locale table", () => {
  const key = Object.keys(en)[0] as StringKey;

  it("returns the English text", () => {
    expect(String(t(key))).toBe(formatMessage(en[key].text, {}, "en"));
    expect(currentLocale()).toBe("en");
  });

  it("formats with values", () => {
    expect(String(t("settings.editing.editorCommand.description"))).toBe(
      "Kinetic fills in {file} and {line}.",
    );
  });

  it("uses the locale's text, and English for a key the table lacks", () => {
    const other = Object.keys(en).find((k) => k !== key) as StringKey;
    setLocale("xx", { [key]: "Xx" });
    expect(currentLocale()).toBe("xx");
    expect(String(t(key))).toBe("Xx");
    expect(String(t(other))).toBe(formatMessage(en[other].text, {}, "en"));
  });

  it("falls back to English when the locale's text does not parse", () => {
    setLocale("xx", { [key]: "Broken {" });
    expect(String(t(key))).toBe(formatMessage(en[key].text, {}, "en"));
  });

  it("goes back to English with setLocale('en', null)", () => {
    setLocale("xx", { [key]: "Xx" });
    setLocale("en", null);
    expect(currentLocale()).toBe("en");
    expect(String(t(key))).toBe(formatMessage(en[key].text, {}, "en"));
  });

  it("formats locale text with that locale's number rules", () => {
    setLocale("fr", { [key]: "{n, number} et {m}" });
    const fr = new Intl.NumberFormat("fr");
    expect(String(t(key, { n: 1234.5, m: 9876 }))).toBe(
      `${fr.format(1234.5)} et ${fr.format(9876)}`,
    );
  });

  it("formats locale text with that locale's plural rules", () => {
    setLocale("pl", {
      [key]: "{n, plural, one {# plik} few {# pliki} many {# plików} other {# pliku}}",
    });
    expect(String(t(key, { n: 3 }))).toBe("3 pliki");
    expect(String(t(key, { n: 5 }))).toBe("5 plików");
    setLocale("ar", {
      [key]: "{n, plural, zero {z} one {o} two {t} few {f} many {m} other {x}}",
    });
    expect([0, 1, 2, 3, 11, 100].map((n) => String(t(key, { n })))).toEqual([
      "z",
      "o",
      "t",
      "f",
      "m",
      "x",
    ]);
  });

  it("treats a malformed locale tag as English", () => {
    setLocale("en_US", { [key]: "{n, number}" });
    expect(currentLocale()).toBe("en");
    expect(String(t(key))).toBe(formatMessage(en[key].text, {}, "en"));
  });

  it("stores the canonical form of a locale tag", () => {
    setLocale("de-de", {});
    expect(currentLocale()).toBe("de-DE");
  });

  it("never throws in the shipped app", () => {
    shipped();
    setLocale("xx", { [key]: "Broken {" });
    expect(String(t(key))).toBe(formatMessage(en[key].text, {}, "en"));
    setLocale("xx", { [key]: "{n, number}" });
    expect(String(t(key, { n: "lots" }))).toBe("{n}");
  });

  it("returns an unknown key as is in the shipped app, and names it in tests", () => {
    // Extensions pass their keys at run time (api.t), so the types cannot rule this out.
    const unknown = "ext.missing.key" as StringKey;
    expect(() => t(unknown)).toThrow(/unknown string key "ext\.missing\.key"/);
    shipped();
    expect(String(t(unknown))).toBe("ext.missing.key");
    setLocale("xx", { [unknown]: "Xx {n}" });
    expect(String(t(unknown, { n: 1 }))).toBe("Xx 1");
  });

  it("never throws in the shipped app when a value cannot become text", () => {
    // Untyped callers (extensions) can pass anything; a symbol makes string concatenation throw
    // a TypeError, which is not a MessageError. Strict builds let it through; the shipped app
    // falls back to English. (The English path's own catch-all is unreachable while no English
    // text has a placeholder; it is the same guard.)
    const bad = { folder: Symbol("x") } as unknown as Record<string, string>;
    const key = "settings.editing.editorCommand.title" as StringKey;
    setLocale("xx", { [key]: "Xx {folder}" });
    expect(() => t(key, bad)).toThrow(TypeError);
    shipped();
    expect(String(t(key, bad))).toBe(en[key].text);
  });

  it("treats a null table as English", () => {
    setLocale("xx", null);
    expect(currentLocale()).toBe("en");
  });

  it("passes the user's own data through unchanged", () => {
    expect(String(userText("My {odd} project"))).toBe("My {odd} project");
  });
});

describe("the English strings file", () => {
  it("has a non-empty translator note on every entry", () => {
    const empty = Object.entries(en).filter(([, e]) => e.note.trim() === "");
    expect(empty).toEqual([]);
  });

  it("uses dotted keys", () => {
    const bad = Object.keys(en).filter((k) => !/^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+)+$/.test(k));
    expect(bad).toEqual([]);
  });

  it("has entries that all parse", () => {
    expect(unparsable(en)).toEqual([]);
  });

  it("the parse check accepts real placeholders and reports bad syntax", () => {
    const sample = {
      ok: { text: "Couldn't open {folder}." },
      plural: { text: "{n, plural, one {# clip} other {# clips}}" },
      bad: { text: "Couldn't open {folder." },
    };
    expect(unparsable(sample)).toEqual(["bad"]);
  });
});

function unparsable(entries: Record<string, { text: string }>): string[] {
  return Object.entries(entries)
    .filter(([, e]) => {
      try {
        checkMessage(e.text);
        return false;
      } catch {
        return true;
      }
    })
    .map(([k]) => k);
}
