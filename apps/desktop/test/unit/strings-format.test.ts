import { afterEach, describe, expect, it, vi } from "vitest";
import {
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
  vi.unstubAllEnvs();
});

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

  it("leaves typographic quotes alone", () => {
    expect(formatMessage("Layout “{name}” saved", { name: "Review" }, "en")).toBe(
      "Layout “Review” saved",
    );
  });
});

describe("formatMessage in production", () => {
  it("renders a missing value as its placeholder instead of throwing", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(formatMessage("Open {name}", {}, "en")).toBe("Open {name}");
    expect(formatMessage("{n, plural, one {# clip} other {# clips}}", {}, "en")).toBe("{n}");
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
    const broken = Object.entries(en).filter(([, e]) => {
      try {
        formatMessage(e.text, new Proxy({}, { get: () => 1, has: () => true }), "en");
        return false;
      } catch {
        return true;
      }
    });
    expect(broken).toEqual([]);
  });
});
