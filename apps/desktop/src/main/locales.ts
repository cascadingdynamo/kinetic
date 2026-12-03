/**
 * The interface languages this build has: one `<code>.json` per language (flat `{ key: text }`)
 * in the bundle's `locales` folder (build.mjs copies `src/shared/strings/locales/` there).
 * English is built in (`shared/strings/en/`) and needs no file. The page reads these through
 * `window.kinetic.strings` (docs/guide/strings.md, "Adding a language").
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { isLocaleCode } from "../shared/strings/languages.js";

/** A language file larger than this is refused (English is about 10 KiB). */
export const MAX_LOCALE_BYTES = 1024 * 1024;

/**
 * The folder main reads language files from: `locales` next to the bundle. A test may name its
 * own folder, honoured only with the test hooks (never in a normal or packaged launch).
 */
export function localesDirFor(
  bundleDir: string,
  o: { localesDir?: string | undefined; testHooks?: boolean | undefined },
): string {
  return o.testHooks === true && o.localesDir ? o.localesDir : join(bundleDir, "locales");
}

/**
 * The language codes this build has, sorted: English always, plus each `<code>.json` file in
 * `dir` whose code is a language code (`de`, `fil`, `pt-BR`); other names and folders are
 * ignored. A missing or unreadable folder gives English alone. Never throws.
 */
export async function listLocales(dir: string): Promise<string[]> {
  const codes = new Set(["en"]);
  try {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const code = entry.name.slice(0, -".json".length);
      if (isLocaleCode(code)) codes.add(code);
    }
  } catch {
    // no folder: English only
  }
  return [...codes].sort();
}

/**
 * One language's texts by key, or null: for English (built in), a code that isn't one (so
 * nothing outside `dir` is ever read), a missing file, a file over 1 MiB, invalid JSON, or
 * anything but an object of texts. Never throws.
 */
export async function loadLocale(
  dir: string,
  code: string,
): Promise<Record<string, string> | null> {
  // English is built in (strings/en/): an en.json is never read
  if (!isLocaleCode(code) || code === "en") return null;
  const file = join(dir, `${code}.json`);
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_LOCALE_BYTES) return null;
    const bytes = await readFile(file);
    // the file may have grown since stat
    if (bytes.byteLength > MAX_LOCALE_BYTES) return null;
    const json: unknown = JSON.parse(bytes.toString("utf8"));
    if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
    const table: Record<string, string> = {};
    for (const [key, text] of Object.entries(json)) {
      if (typeof text !== "string") return null;
      // defineProperty: a "__proto__" key stays a key, never the table's prototype
      Object.defineProperty(table, key, {
        value: text,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return table;
  } catch {
    return null;
  }
}
