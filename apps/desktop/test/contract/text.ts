import type { ApiText, KineticApi } from "../../src/ui/extension-api/index.js";

let next = 0;

/**
 * Test words as `ApiText` for a title or toast in a contract test that is not about strings: they
 * are registered as one of the owner's own strings (a `console` entry, which the copy lint takes
 * for any short words) and come back from `api.t`, the only text the API accepts.
 */
export function text(api: KineticApi, words: string): ApiText {
  const key = `${api.owner}.test-words.w${next++}`;
  api.registerStrings("en", { [key]: { text: words, slot: "console", note: "Test words." } });
  return api.t(key);
}
