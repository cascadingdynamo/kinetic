/**
 * The UI never checks the machine itself (ADR 0012): it reads `machineFacts()`
 * (apps/desktop/src/ui/machine-facts.ts), which main filled once at startup, and a thing that only
 * exists on some machines declares `requires`. A UI-side check would be untestable per OS, and
 * the renderer's user agent can't tell an Ubuntu-based system from an Arch-based one anyway.
 *
 * Found, comments left out (string contents are read as code):
 * - `process.platform`, `navigator.platform`, `navigator.userAgent`, `navigator.userAgentData`,
 *   also behind `window.` or `globalThis.`, with `?.`, or as `navigator["userAgent"]`;
 * - any `.platform()` call (`os.platform()`), and `platform` imported from `os` or `node:os`;
 * - those names destructured from `process` or `navigator` (`const { platform } = process`).
 * A read through an alias it can't see (`const p = process; p.platform`) is left to review.
 */

/** UI files that keep their own platform code: the preload is the machine's side of the bridge. */
export const PLATFORM_CHECK_FREE = new Set(["apps/desktop/src/ui/preload.ts"]);

export interface PlatformCheck {
  /** 1-based. */
  line: number;
  /** What was read, spaces left out (`process.platform`, `os.platform()`). */
  text: string;
}

const NAMES = "platform|userAgentData|userAgent";
const ACCESS = new RegExp(
  `\\b(?:process|navigator)\\s*(?:\\?\\.|\\.)\\s*(?:${NAMES})\\b|\\b(?:process|navigator)\\s*(?:\\?\\.)?\\s*\\[\\s*(["'])(?:${NAMES})\\1\\s*\\]`,
  "g",
);
const CALL = /\b\w+\s*(?:\?\.|\.)\s*platform\s*\(\s*\)?/g;
const DESTRUCTURE =
  /\{([^{}]*)\}\s*=\s*(?:(?:window|globalThis)\s*\??\.\s*)?(process|navigator)\b/g;
const OS_IMPORT = /\bimport\s*(?:type\s*)?\{([^{}]*)\}\s*from\s*["'](?:node:)?os["']/g;
/** A banned name as a destructured or imported key (`platform`, `userAgent: ua`, `platform as p`). */
const KEY = new RegExp(`(?:^|[{,])\\s*(?:${NAMES})\\s*(?=[,:}]|\\bas\\b|$)`);

/** `text` with its comments blanked (newlines kept, so lines still count); strings kept. */
export function withoutComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
    } else if (c === '"' || c === "'" || c === "`") {
      out += c;
      i++;
      while (i < text.length && text[i] !== c) {
        if (text[i] === "\\") {
          out += text[i];
          i++;
        }
        out += text[i] ?? "";
        i++;
      }
      out += text[i] ?? "";
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The platform checks in `text`, in the order they appear. */
export function findPlatformChecks(text: string): PlatformCheck[] {
  const code = withoutComments(text);
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const found: { index: number; text: string }[] = [];
  for (const m of code.matchAll(ACCESS))
    found.push({
      index: m.index,
      text: m[0].replace(/\s+|\?/g, "").replace(/\[(["'])(\w+)\1\]/, ".$2"),
    });
  for (const m of code.matchAll(CALL))
    found.push({ index: m.index, text: m[0].replace(/\s+|\?/g, "") });
  for (const m of code.matchAll(DESTRUCTURE)) {
    const key = KEY.exec((m[1] ?? "").replace(/\s+/g, " "));
    if (key) found.push({ index: m.index, text: `${key[0].replace(/[{,\s]/g, "")} from ${m[2]}` });
  }
  for (const m of code.matchAll(OS_IMPORT)) {
    if (KEY.test((m[1] ?? "").replace(/\s+/g, " ")))
      found.push({ index: m.index, text: "platform from os" });
  }
  return found
    .sort((a, b) => a.index - b.index)
    .map((f) => ({ line: lineAt(f.index), text: f.text }));
}
