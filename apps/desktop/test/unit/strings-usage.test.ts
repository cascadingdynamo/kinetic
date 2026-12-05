// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures are source text that holds template literals
/**
 * The key-usage check (#21, docs/guide/strings.md): every key the code uses is in the English
 * strings file, and every key there is used. A key is used by a `t("…")` call (`api.t(`,
 * `t?.(` and `t("…" as StringKey)` too) or as a key-shaped value of a text object key
 * (`title: "settings.section.video"`: registries keep keys and `t` reads them later). A raw key in
 * a JSX attribute is not a use: it would show the key itself, and the literal-text guard reports it. It reads every script under `src/ui` and `src/shared`.
 * A computed key (`t(key)`) names no key here; the literal-text guard reports it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../../src/shared/strings/index.js";
import { isUiScript, KEY_SHAPE, keyCalls, textLiterals, UI_DIR, uiFiles } from "./look-scan.js";

/**
 * Keys allowed to be unused, each with its reason. A stale entry (a key that is used, or that
 * English no longer has) fails, so the list only shrinks.
 */
/** The New Project dialog's words (#59): added with the registry, read once the dialog is built. */
const NEW_PROJECT_DIALOG = "the New Project dialog (#59) is built in a later task of its plan";
const UNUSED_OK: Record<string, string> = {
  "newProject.title": NEW_PROJECT_DIALOG,
  "newProject.startFrom": NEW_PROJECT_DIALOG,
  "newProject.size": NEW_PROJECT_DIALOG,
  "newProject.size.custom": NEW_PROJECT_DIALOG,
  "newProject.width": NEW_PROJECT_DIALOG,
  "newProject.height": NEW_PROJECT_DIALOG,
  "newProject.fps": NEW_PROJECT_DIALOG,
  "newProject.name": NEW_PROJECT_DIALOG,
  "newProject.folder": NEW_PROJECT_DIALOG,
  "newProject.chooseFolder": NEW_PROJECT_DIALOG,
  "newProject.search": NEW_PROJECT_DIALOG,
  "newProject.noMatch": NEW_PROJECT_DIALOG,
  "newProject.create": NEW_PROJECT_DIALOG,
  "newProject.error.empty": NEW_PROJECT_DIALOG,
  "newProject.error.badChars": NEW_PROJECT_DIALOG,
  "newProject.error.trailing": NEW_PROJECT_DIALOG,
  "newProject.error.reserved": NEW_PROJECT_DIALOG,
  "newProject.error.tooLong": NEW_PROJECT_DIALOG,
  "newProject.error.taken": NEW_PROJECT_DIALOG,
  "newProject.error.io": NEW_PROJECT_DIALOG,
  "newProject.error.badName": NEW_PROJECT_DIALOG,
  "newProject.error.badSize": NEW_PROJECT_DIALOG,
  "newProject.error.noTemplate": NEW_PROJECT_DIALOG,
};

/** The keys one source uses, once each: `t("…")` keys, and key-shaped literals given as text. */
export function usedKeys(src: string): string[] {
  return [
    ...new Set([
      ...keyCalls(src).flatMap((c) => (c.key === null ? [] : [c.key])),
      ...textLiterals(src)
        .filter((h) => h.where === "key" && KEY_SHAPE.test(h.text))
        .map((h) => h.text),
    ]),
  ];
}

const SHARED_DIR = join(UI_DIR, "..", "shared");
const sources = [...uiFiles(/./), ...uiFiles(/./, SHARED_DIR)].filter((f) =>
  isUiScript(f.slice(f.lastIndexOf("/") + 1)),
);
const used = new Set(sources.flatMap((f) => usedKeys(readFileSync(f, "utf8"))));

describe("usedKeys", () => {
  it("reads t calls, extension t calls and keys in text props", () => {
    expect(usedKeys('t("app.open")')).toEqual(["app.open"]);
    expect(usedKeys("api.t('ext.panel.title', { n })")).toEqual(["ext.panel.title"]);
    expect(usedKeys('<Button title={t("app.open")} />')).toEqual(["app.open"]);
    expect(usedKeys('const s = { title: "settings.section.video" };')).toEqual([
      "settings.section.video",
    ]);
    expect(usedKeys('const s = { title: "settings." + "section.video" };')).toEqual([
      "settings.section.video",
    ]);
    expect(usedKeys('<b title={t?.("a.b")} />')).toEqual(["a.b"]);
    expect(usedKeys('t("a.b" as StringKey)')).toEqual(["a.b"]);
    expect(usedKeys("t(`a.b`)")).toEqual(["a.b"]);
  });

  it("counts no raw key in a JSX attribute as used: the guard reports it", () => {
    expect(usedKeys('<Row label="settings.output.runsKept.title" />')).toEqual([]);
  });

  it("names no key for a computed key or for words", () => {
    expect(usedKeys("t(key)")).toEqual([]);
    expect(usedKeys("t(`a.${b}`)")).toEqual([]);
    expect(usedKeys('<Button title="Open" />')).toEqual([]);
    expect(usedKeys('const s = { id: "settings.section.video" };')).toEqual([]);
  });
});

describe("the strings file and the code agree", () => {
  it("uses only keys the English file has", () => {
    expect([...used].filter((k) => !Object.hasOwn(en, k)).sort()).toEqual([]);
  });

  it("uses every key of the English file, or lists it with a reason", () => {
    const unused = Object.keys(en).filter((k) => !used.has(k) && !Object.hasOwn(UNUSED_OK, k));
    expect(unused).toEqual([]);
  });

  it("lists only unused English keys, each with a reason", () => {
    for (const [key, reason] of Object.entries(UNUSED_OK)) {
      expect(Object.hasOwn(en, key), `${key}: not in the English file`).toBe(true);
      expect(used.has(key), `${key}: used now, so drop it from UNUSED_OK`).toBe(false);
      expect(reason.trim(), key).not.toBe("");
    }
  });
});
