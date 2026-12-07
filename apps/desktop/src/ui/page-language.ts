/**
 * The page says its language (#255, WCAG 2.2 SC 3.1.1 Language of Page): the main document's
 * `<html lang>` and `dir` follow the strings language, at start and on every change, so a screen
 * reader reads the words in the language they are in. The one place they are set: every extra
 * window copies the main document's and keeps them in step (`ui/windows/mount.ts`).
 */
import { currentLocale, subscribeLocale } from "../shared/strings/index.js";
import { localeDirection } from "../shared/strings/languages.js";
import { mainDocument } from "./look/kit/host-window.js";

/** Sets `doc`'s `<html lang>` and `dir` from the strings language now and after every change;
    returns the stop. */
export function followPageLanguage(doc: Document = mainDocument()): () => void {
  const show = (code: string) => {
    doc.documentElement.lang = code;
    doc.documentElement.dir = localeDirection(code);
  };
  show(currentLocale());
  return subscribeLocale(show);
}
