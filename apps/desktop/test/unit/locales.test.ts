/**
 * Locale files and the language setting (plan Task 8): main lists and loads `<code>.json` files
 * from its locales folder, the language setting's options come from that list (each named in its
 * own language), and the page loads the chosen language before its first render.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  listLocales,
  loadLocale,
  localesDirFor,
  MAX_LOCALE_BYTES,
} from "../../src/main/locales.js";
import { CORE_SETTINGS, coreSettings } from "../../src/shared/settings/core.js";
import { resolveValue, schemaOf } from "../../src/shared/settings/define.js";
import type { EnumSetting } from "../../src/shared/settings/types.js";
import { setLocale, t } from "../../src/shared/strings/index.js";
import { isLocaleCode, languageName, languageOptions } from "../../src/shared/strings/languages.js";

const FIXTURES = resolve(__dirname, "../fixtures/locales");
const LANGUAGE = "kinetic.appearance.language";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-locales-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("listLocales", () => {
  it("lists well-named .json files and always English", async () => {
    const dir = temp();
    for (const name of [
      "xx.json",
      "de-DE.json",
      "..json",
      ".xx.json",
      "x..json",
      "DE.json",
      "de_DE.json",
      "de-de.json",
      "toolong.json",
      "fr.json.bak",
      "notes.txt",
    ])
      writeFileSync(join(dir, name), "{}");
    // a folder with a locale's name is not a file
    mkdirSync(join(dir, "it.json"));
    expect(await listLocales(dir)).toEqual(["de-DE", "en", "xx"]);
  });

  it("gives English alone for a folder that is missing or empty", async () => {
    expect(await listLocales(join(temp(), "nope"))).toEqual(["en"]);
    expect(await listLocales(temp())).toEqual(["en"]);
  });

  it("lists English once even when an en.json is there", async () => {
    const dir = temp();
    writeFileSync(join(dir, "en.json"), "{}");
    expect(await listLocales(dir)).toEqual(["en"]);
  });
});

describe("loadLocale", () => {
  it("loads the fixture", async () => {
    const table = await loadLocale(FIXTURES, "xx");
    expect(table?.["settings.section.appearance"]).toBe("Xx Àppéàràncé");
  });

  it("refuses a code that isn't one, never reading outside the folder", async () => {
    const dir = temp();
    const inner = join(dir, "locales");
    mkdirSync(inner);
    writeFileSync(join(dir, "etc.json"), JSON.stringify({ a: "x" }));
    for (const code of ["../etc", "..", "", "EN", "de_DE", "de-de", "x/y", "a\0b", "toolong"])
      expect(await loadLocale(inner, code), code).toBeNull();
  });

  it("gives null for a missing file, a folder, invalid JSON or a value that isn't text", async () => {
    const dir = temp();
    mkdirSync(join(dir, "it.json"));
    writeFileSync(join(dir, "aa.json"), "{ not json");
    writeFileSync(join(dir, "ab.json"), JSON.stringify({ a: 1 }));
    writeFileSync(join(dir, "ac.json"), JSON.stringify(["x"]));
    writeFileSync(join(dir, "ad.json"), "null");
    writeFileSync(join(dir, "ae.json"), JSON.stringify({ a: "x", b: { c: "y" } }));
    for (const code of ["zz", "it", "aa", "ab", "ac", "ad", "ae"])
      expect(await loadLocale(dir, code), code).toBeNull();
  });

  it("refuses a file over 1 MiB", async () => {
    const dir = temp();
    const big = { a: "x".repeat(2 * 1024 * 1024) };
    writeFileSync(join(dir, "aa.json"), JSON.stringify(big));
    expect(await loadLocale(dir, "aa")).toBeNull();
    const fits = { a: "x".repeat(MAX_LOCALE_BYTES - 20) };
    writeFileSync(join(dir, "ab.json"), JSON.stringify(fits));
    expect((await loadLocale(dir, "ab"))?.a).toHaveLength(MAX_LOCALE_BYTES - 20);
  });

  it("keeps a __proto__ key as data, never as the table's prototype", async () => {
    const dir = temp();
    writeFileSync(join(dir, "aa.json"), '{"__proto__": "x", "a": "y"}');
    const table = await loadLocale(dir, "aa");
    expect(table?.a).toBe("y");
    expect(Object.getPrototypeOf(table)).toBe(Object.prototype);
    expect(Object.hasOwn(table as object, "__proto__")).toBe(true);
  });
});

describe("localesDirFor", () => {
  it("is the bundle's locales folder; a test folder counts only with the test hooks", () => {
    expect(localesDirFor("/app/dist", {})).toBe(join("/app/dist", "locales"));
    expect(localesDirFor("/app/dist", { localesDir: "/t" })).toBe(join("/app/dist", "locales"));
    expect(localesDirFor("/app/dist", { localesDir: "/t", testHooks: true })).toBe("/t");
  });
});

describe("language names and options", () => {
  it("names each language in itself, not in the current language", () => {
    expect(languageName("de")).toBe("Deutsch");
    expect(languageName("de-DE")).toBe(
      new Intl.DisplayNames(["de-DE"], { type: "language" }).of("de-DE"),
    );
    // no name known: the code itself
    expect(languageName("xx")).toBe("xx");
  });

  it("tells the two Englishes apart: Intl alone says only English and British English", () => {
    expect(languageName("en")).toBe("English (US)");
    expect(languageName("en-GB")).toBe("English (UK)");
    // a region of English we have no word for keeps the Intl name
    expect(languageName("en-AU")).toBe(
      new Intl.DisplayNames(["en-AU"], { type: "language" }).of("en-AU"),
    );
  });

  it("checks the code's shape", () => {
    expect(isLocaleCode("pt-BR")).toBe(true);
    expect(isLocaleCode("fil")).toBe(true);
    for (const bad of ["../x", "PT", "pt-br", "pt_BR", "toolong", "", 3])
      expect(isLocaleCode(bad)).toBe(false);
  });

  it("makes options with a name, never a strings key: no language file can rename English", () => {
    expect(languageOptions(["de", "en"])).toEqual([
      { value: "de", name: "Deutsch" },
      { value: "en", name: "English (US)" },
    ]);
  });

  it("puts this build's languages on the language setting without touching CORE_SETTINGS", () => {
    const before = CORE_SETTINGS.find((d) => d.id === LANGUAGE) as EnumSetting;
    const defs = coreSettings(["de", "en", "xx"]);
    const lang = defs.find((d) => d.id === LANGUAGE) as EnumSetting;
    expect(lang.kind.options.map((o) => o.value)).toEqual(["de", "en", "xx"]);
    expect(schemaOf(lang).safeParse("xx").success).toBe(true);
    expect(resolveValue(lang, "zz", true)).toEqual({ value: "en", bad: true });
    // the shared declaration is unchanged: English only
    expect(CORE_SETTINGS.find((d) => d.id === LANGUAGE)).toBe(before);
    expect(before.kind.options).toEqual([{ value: "en", name: "English (US)" }]);
    // every other setting is the same object
    expect(defs.filter((d) => d.id !== LANGUAGE)).toEqual(
      CORE_SETTINGS.filter((d) => d.id !== LANGUAGE),
    );
  });

  it("always offers English, and drops codes that aren't codes", () => {
    const lang = coreSettings(["../x", "de"]).find((d) => d.id === LANGUAGE) as EnumSetting;
    expect(lang.kind.options.map((o) => o.value)).toEqual(["de", "en"]);
  });
});

// ---- The page: the language loads before the first render ----

type Strings = typeof import("../../src/shared/strings/index.js");
type Language = typeof import("../../src/ui/settings/language.js");
type Runtime = typeof import("../../src/ui/settings/registry.js");

/** A fake bridge: settings as stored, and the strings calls answered by main's own functions. */
function fakeWindow(user: Record<string, unknown>, dir: string) {
  const strings = {
    locales: vi.fn(() => listLocales(dir)),
    load: vi.fn((code: string) => loadLocale(dir, code)),
  };
  const settings = {
    all: vi.fn(async () => ({ user: structuredClone(user), machine: {} })),
    set: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    onChanged: vi.fn(() => () => {}),
  };
  return { kinetic: { settings, strings } };
}

let s: Strings;
let lang: Language;
let rt: Runtime;
let win: ReturnType<typeof fakeWindow>;

async function startPage(user: Record<string, unknown>, dir = FIXTURES) {
  win = fakeWindow(user, dir);
  vi.stubGlobal("window", win);
  vi.resetModules();
  s = await import("../../src/shared/strings/index.js");
  rt = await import("../../src/ui/settings/registry.js");
  lang = await import("../../src/ui/settings/language.js");
  await rt.loadSettings();
  await lang.loadLanguage();
}

describe("loadLanguage (the page's start)", () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.unstubAllGlobals());

  it("uses the stored language's file: t gives its text, English for keys it lacks", async () => {
    await startPage({ [LANGUAGE]: "xx" });
    expect(s.currentLocale()).toBe("xx");
    expect(s.t("settings.section.appearance")).toBe("Xx Àppéàràncé");
    expect(s.t("preview.frame.value", { frame: "12" })).toBe("Xx fràmé 12");
    expect(s.t("settings.section.editing")).toBe("Editing");
    expect(lang.takeLanguageNotice()).toBeNull();
    expect(rt.getValue(LANGUAGE)).toBe("xx");
  });

  it("fills the setting's options from the folder", async () => {
    await startPage({});
    const def = rt.listSettings().find((d) => d.id === LANGUAGE) as EnumSetting;
    expect(def.kind.options).toEqual([
      { value: "en", name: "English (US)" },
      { value: "xx", name: "xx" },
    ]);
    expect(s.currentLocale()).toBe("en");
    // English needs no file
    expect(win.kinetic.strings.load).not.toHaveBeenCalled();
  });

  it("falls back to English with one notice when the file is gone, and keeps the setting", async () => {
    await startPage({ [LANGUAGE]: "zz" });
    expect(s.currentLocale()).toBe("en");
    expect(s.t("settings.section.appearance")).toBe("Appearance");
    expect(lang.takeLanguageNotice()).toEqual({
      key: "settings.notice.languageUnavailable",
      language: "zz",
    });
    expect(lang.takeLanguageNotice()).toBeNull();
    // the stored value stays: nothing was written or reset
    expect(win.kinetic.settings.set).not.toHaveBeenCalled();
    expect(win.kinetic.settings.reset).not.toHaveBeenCalled();
    expect(rt.isBad(LANGUAGE)).toBe(true);
  });

  it("falls back to English with one notice when the file can't be used", async () => {
    const dir = temp();
    writeFileSync(join(dir, "de.json"), "{ broken");
    await startPage({ [LANGUAGE]: "de" }, dir);
    expect(s.currentLocale()).toBe("en");
    expect(lang.takeLanguageNotice()).toEqual({
      key: "settings.notice.languageUnavailable",
      language: "Deutsch",
    });
  });

  it("uses English silently for a stored value that is no language code (main reports bad values)", async () => {
    await startPage({ [LANGUAGE]: 42 });
    expect(s.currentLocale()).toBe("en");
    expect(lang.takeLanguageNotice()).toBeNull();
    expect(win.kinetic.strings.load).not.toHaveBeenCalled();
  });

  it("never rejects, and renders in English when main doesn't answer in time", async () => {
    win = fakeWindow({ [LANGUAGE]: "xx" }, FIXTURES);
    win.kinetic.strings.locales = vi.fn(() => new Promise<string[]>(() => {}));
    vi.stubGlobal("window", win);
    vi.resetModules();
    s = await import("../../src/shared/strings/index.js");
    rt = await import("../../src/ui/settings/registry.js");
    lang = await import("../../src/ui/settings/language.js");
    await rt.loadSettings();
    await lang.loadLanguage(20);
    expect(s.currentLocale()).toBe("en");
    expect(lang.takeLanguageNotice()).toBeNull();
  });

  it("drops keys the lint refuses (a tampered file): English for those, the rest translated, logged", async () => {
    const dir = temp();
    writeFileSync(
      join(dir, "de.json"),
      JSON.stringify({
        "settings.section.appearance": "Darstellung",
        // wrong placeholder name: in the shipped app this would print a raw {nope}
        "preview.frame.value": "Bild {nope}",
        "settings.section.editing": "",
        "acme.not.english": "x",
      }),
    );
    win = fakeWindow({ [LANGUAGE]: "de" }, dir);
    const sent: unknown[] = [];
    vi.stubGlobal("window", {
      kinetic: { ...win.kinetic, diagnostics: { send: (m: unknown) => sent.push(m) } },
    });
    vi.resetModules();
    s = await import("../../src/shared/strings/index.js");
    rt = await import("../../src/ui/settings/registry.js");
    lang = await import("../../src/ui/settings/language.js");
    await rt.loadSettings();
    await lang.loadLanguage();
    expect(s.currentLocale()).toBe("de");
    expect(s.t("settings.section.appearance")).toBe("Darstellung");
    expect(s.t("preview.frame.value", { frame: "12" })).toBe("Frame 12");
    expect(s.t("settings.section.editing")).toBe("Editing");
    expect(lang.takeLanguageNotice()).toBeNull();
    const log = JSON.stringify(sent);
    for (const key of ["preview.frame.value", "settings.section.editing", "acme.not.english"])
      expect(log).toContain(key);
    expect(log).not.toContain("settings.section.appearance");
  });

  it("waits at most one shared limit for both language calls", async () => {
    vi.useFakeTimers();
    win = fakeWindow({ [LANGUAGE]: "xx" }, FIXTURES);
    win.kinetic.strings.locales = vi.fn(
      () => new Promise<string[]>((r) => setTimeout(() => r(["en", "xx"]), 2000)),
    );
    win.kinetic.strings.load = vi.fn(() => new Promise<Record<string, string> | null>(() => {}));
    vi.stubGlobal("window", win);
    vi.resetModules();
    s = await import("../../src/shared/strings/index.js");
    rt = await import("../../src/ui/settings/registry.js");
    lang = await import("../../src/ui/settings/language.js");
    await rt.loadSettings();
    let done = false;
    const run = lang.loadLanguage(3000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(win.kinetic.strings.load).toHaveBeenCalledWith("xx");
    expect(done).toBe(false);
    // the load gets only what is left of the 3 s, not 3 s of its own
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(true);
    await run;
    expect(s.currentLocale()).toBe("en");
    vi.useRealTimers();
  });

  it("never rejects when the bridge throws", async () => {
    win = fakeWindow({ [LANGUAGE]: "xx" }, FIXTURES);
    win.kinetic.strings.load = vi.fn(async () => {
      throw new Error("ipc gone");
    });
    vi.stubGlobal("window", win);
    vi.resetModules();
    s = await import("../../src/shared/strings/index.js");
    rt = await import("../../src/ui/settings/registry.js");
    lang = await import("../../src/ui/settings/language.js");
    await rt.loadSettings();
    await expect(lang.loadLanguage()).resolves.toBeUndefined();
    expect(s.currentLocale()).toBe("en");
  });
});

describe("the palette's default lines in another language", () => {
  afterEach(() => setLocale("en", null));

  it("palette.does.openSetting keeps its {setting} in the xx fixture", async () => {
    const table = await loadLocale(FIXTURES, "xx");
    expect(table?.["palette.does.openSetting"]).toBeDefined();
    setLocale("xx", table);
    const line = String(t("palette.does.openSetting", { setting: "X" }));
    expect(line).toBe(table?.["palette.does.openSetting"]?.replace("{setting}", "X"));
    expect(line).toContain("X");
    expect(line).not.toBe("Opens Settings at X");
  });
});
