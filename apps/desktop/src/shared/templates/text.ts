/** The words of a template's title or default name (`TemplateText`), wherever they are shown. */
import { en, t, type UiText, userText } from "../strings/index.js";
import type { TemplateText } from "./types.js";

/** A strings key's words in the current language, or typed text as it is. */
export function templateText(x: TemplateText): UiText {
  return typeof x === "string" ? t(x) : userText(x.text);
}

/** Whether `x` is a `TemplateText` that can be shown: a key the English strings hold, or typed
    text with something in it. */
export function isTemplateText(x: unknown): x is TemplateText {
  if (typeof x === "string") return Object.hasOwn(en, x);
  if (typeof x !== "object" || x === null) return false;
  const text = (x as { text?: unknown }).text;
  return typeof text === "string" && text.trim() !== "";
}
