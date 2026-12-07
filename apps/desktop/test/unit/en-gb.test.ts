/**
 * English (UK): `locales/en-GB.json` holds only the texts that differ from the built-in US English,
 * every other key falls back to `en`, and the file stays complete (issue #139).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listLocales, loadLocale } from "../../src/main/locales.js";
import { en, type StringEntry, setLocale, t } from "../../src/shared/strings/index.js";
import { languageOptions } from "../../src/shared/strings/languages.js";
import { lintLocale, US_SPELLINGS } from "../../src/shared/strings/lint.js";

const DIR = resolve(__dirname, "../../src/shared/strings/locales");
const file = JSON.parse(readFileSync(resolve(DIR, "en-GB.json"), "utf8")) as Record<string, string>;
const keys = Object.keys(file);

afterEach(() => setLocale("en", null));

describe("en-GB.json", () => {
  it("is listed as a language, named English (UK)", async () => {
    expect(await listLocales(DIR)).toContain("en-GB");
    expect(languageOptions(await listLocales(DIR))).toContainEqual({
      value: "en-GB",
      name: "English (UK)",
    });
  });

  it("loads", async () => {
    expect(await loadLocale(DIR, "en-GB")).toEqual(file);
  });

  it("passes the language-file lint", () => {
    expect(lintLocale("en-GB", file, en as Record<string, StringEntry>)).toEqual([]);
  });

  it("holds only texts that differ from English, in UK spelling", () => {
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const us = en[key as keyof typeof en].text;
      expect(file[key], key).not.toBe(us);
      expect(
        US_SPELLINGS.some((s) => s.uk.test(file[key] as string)),
        `${key}: the UK text has no UK spelling`,
      ).toBe(true);
    }
  });

  it("follows the English: apart from spelling, each text is the English text (generated areas change with the engine)", () => {
    // each spelling family becomes one token (#0#, #1#, …) in both languages
    const spelling = (text: string) =>
      US_SPELLINGS.reduce(
        (t, s, i) =>
          t
            .replace(new RegExp(s.uk.source, "gi"), `#${i}#`)
            .replace(new RegExp(s.us.source, "gi"), `#${i}#`),
        text,
      );
    for (const key of keys)
      expect(spelling(file[key] as string), key).toBe(spelling(en[key as keyof typeof en].text));
  });

  it("is complete: every English text with a US spelling has an entry (a new string can't show US spelling in UK English)", () => {
    const missing = Object.entries(en)
      .filter(([, e]) => US_SPELLINGS.some((s) => s.us.test(e.text)))
      .map(([key]) => key)
      .filter((key) => !Object.hasOwn(file, key));
    expect(missing).toEqual([]);
  });

  it("shows no US spelling in any text it holds", () => {
    for (const key of keys)
      expect(
        US_SPELLINGS.some((s) => s.us.test(file[key] as string)),
        key,
      ).toBe(false);
  });
});

describe("falling back from en-GB to English", () => {
  it("uses the en-GB text for a key it has, and the English text for every other", () => {
    setLocale("en-GB", file);
    const [first] = keys as [keyof typeof en];
    expect(t(first)).toBe(file[first]);
    const other = Object.keys(en).find((k) => !Object.hasOwn(file, k)) as keyof typeof en;
    expect(t(other)).toBe(en[other].text);
  });

  it("is its own locale, not English and not a pseudo-language", () => {
    setLocale("en-GB", file);
    expect(t("layout.tab.maximize")).toBe("Maximise");
    setLocale("en", null);
    expect(t("layout.tab.maximize")).toBe("Maximize");
  });

  it("formats English's text for a key the table lacks with the active language's number rules", () => {
    const key = "preview.frame.value";
    setLocale("en-GB", {});
    expect(t(key, { frame: 1234 })).toBe("Frame 1,234");
    // the same fallback in a language that groups digits differently: not "en"'s comma
    setLocale("de", {});
    expect(t(key, { frame: 1234 })).toBe("Frame 1.234");
  });

  it("picks a fallback plural with English's rules, and formats its numbers in the language", () => {
    const key = "project.reload.components";
    // French counts 0 as "one": English's words must still say "0 components"
    setLocale("fr", {});
    expect(t(key, { count: 0 })).toBe("0 components rebuilt");
    expect(t(key, { count: 1 })).toBe("1 component rebuilt");
    expect(t(key, { count: 1234 })).toBe(
      `${new Intl.NumberFormat("fr").format(1234)} components rebuilt`,
    );
  });

  it("falls back to English for a key the table lacks", () => {
    setLocale("en-GB", {});
    expect(t("layout.tab.maximize")).toBe("Maximize");
  });
});
