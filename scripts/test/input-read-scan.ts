/**
 * Finds a read of the app straight after raw input, for the guard in no-input-reads.test.ts
 * (issue #149).
 *
 * The harness orders every read of the app (`app.ui`, a `waitFor` poll, `capture`, the clipboard,
 * the title) after input sent before it: it first waits until the page has handled that input
 * (input-order.ts). So a read after `press` or `typeText` sees what the keys' handlers did. What
 * it cannot know is whether the effect has happened by then: raw input (`app.input`, and the drag
 * phases `app.press([x, y])`, `app.moveHeld`, `app.release`) is mostly the pointer, whose effects
 * (a hover, a scrub's value, a copied text) the page makes on its next frame or later; and a file
 * on disk is not ordered at all. So after raw input, the next statement that
 * reads the app must come after an awaited wait for the effect (`settle`, `whenSettled`,
 * `waitFor`, `expectChange`, `drag`, `vi.waitFor`, `expect.poll`, `tabInto`, or an awaited promise
 * made before the input: `const done = app.expectChange(…); app.input(…); await done;`), or carry
 * a `// input-read: <reason>` line right above it.
 *
 * Read in order, by statement (statement-scan.ts), within the block that sent the input: leaving
 * that block ends the watch. Functions declared in the same file count for what they do: one that
 * waits is a wait, one that reads (before any wait of its own) is a read, and one that sends raw
 * input and does not wait after it is raw input.
 */
import { type Statement, statements } from "./statement-scan.js";

/** Raw input: the harness's `input`, and the drag phases (`app.press` takes a point, an array). */
const RAW_INPUT = /\.\s*(?:input\s*\(|moveHeld\s*\(|release\s*\(|press\s*\(\s*\[)/;
/** A read of the app: page code, pixels, what main reports, the clipboard, files. */
const READ =
  /\.\s*(?:ui|capture|clipboardText|clipboardPicture|title|errors|folders|zoom|nativeMenu)\s*\(|\b(?:readFileSync|existsSync|readdirSync|statSync)\s*\(/;
/** A wait for an effect. */
const WAIT =
  /\.\s*(?:settle|whenSettled|waitFor|waitUntil|expectChange|drag|poll)\s*\(|\btabInto\s*\(/;
/** `await name;`: a promise made before the input (an expectChange's). */
const AWAIT_PROMISE = /^\s*await\s+[A-Za-z_$][\w$]*\s*;?\s*$/;
const MARKER = /^\s*\/\/ input-read: \S/;
/** A block that runs in place: a loop or a branch (not a function's body). */
const CONTROL = /^\s*(?:\}\s*)?(?:for|while|do|if|else|try|catch|finally)\b/;
const ID = "[A-Za-z_$][\\w$]*";
/** `const name = (…) =>`, `const name = async function`, `function name(` and `async function`. */
const DECL = new RegExp(
  `^\\s*(?:export\\s+)?(?:(?:const|let)\\s+(${ID})\\s*=\\s*(?:async\\s+)?(?:\\(|${ID}\\s*=>|function\\b)|(?:async\\s+)?function\\s+(${ID})\\s*\\()`,
);

type Kind = "wait" | "read" | "input";

/** A call of one of `names` in `text`, not as a method or a declaration. */
const calls = (names: Iterable<string>) => {
  const list = [...names];
  return list.length === 0
    ? /$^/
    : new RegExp(`(?<![\\w$.])(?:${list.map((n) => n.replace(/\$/g, "\\$")).join("|")})\\s*\\(`);
};

/** What one statement does, first thing that counts: a wait, a read, or raw input. */
function kindOf(text: string, helpers: Map<string, Kind>): Kind | null {
  const by = (k: Kind) => calls([...helpers].filter(([, v]) => v === k).map(([n]) => n));
  if (WAIT.test(text) || AWAIT_PROMISE.test(text) || by("wait").test(text)) return "wait";
  if (RAW_INPUT.test(text) || by("input").test(text)) return "input";
  if (READ.test(text) || by("read").test(text)) return "read";
  return null;
}

/** What a function's body does as a whole, read statement by statement. */
function bodyKind(body: Statement[], helpers: Map<string, Kind>): Kind | null {
  let sawInput = false;
  let first: Kind | null = null;
  for (const s of body) {
    const k = kindOf(s.text, helpers);
    if (k === null) continue;
    first ??= k;
    if (k === "input") sawInput = true;
    else if (k === "wait") sawInput = false;
  }
  if (sawInput) return "input";
  return first === "input" ? "wait" : first;
}

export interface InputRead {
  /** The 1-based line of the read. */
  line: number;
  /** The 1-based line of the raw input it follows. */
  after: number;
}

/** Reads in `text` that come straight after raw input with no wait between and no marker. */
export function findInputReads(text: string): InputRead[] {
  const lines = text.split(/\r?\n/);
  const all = statements(text);
  // the functions declared here: what each does, worked out until nothing changes
  const decls: { name: string; body: Statement[] }[] = [];
  all.forEach((s, i) => {
    const m = DECL.exec(s.text);
    const name = m?.[1] ?? m?.[2];
    if (!name) return;
    const body = [s];
    for (let j = i + 1; j < all.length && (all[j] as Statement).depth > s.depth; j++)
      body.push(all[j] as Statement);
    // a one-statement function is its own body; a block body is the statements inside it
    decls.push({
      name,
      body: body.length > 1 ? body.slice(1) : [{ ...s, text: s.text.replace(DECL, "") }],
    });
  });
  const helpers = new Map<string, Kind>();
  for (let round = 0; round < 5; round++) {
    let changed = false;
    for (const d of decls) {
      const k = bodyKind(d.body, helpers);
      if (k !== null && helpers.get(d.name) !== k) {
        helpers.set(d.name, k);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const found: InputRead[] = [];
  let watch: { line: number; depth: number } | null = null;
  // the statement that opened each block around the current one, by depth
  const openers: (Statement | undefined)[] = [];
  let prev: Statement | undefined;
  for (const s of all) {
    if (prev && s.depth > prev.depth) openers[s.depth] = prev;
    prev = s;
    // leaving a loop or a branch keeps watching (the input ran); leaving a function does not
    if (watch && s.depth < watch.depth) {
      const left = openers.slice(s.depth + 1, watch.depth + 1);
      watch = left.every((o) => o !== undefined && CONTROL.test(o.text))
        ? { line: watch.line, depth: s.depth }
        : null;
    }
    // a declaration is not run where it stands
    if (DECL.test(s.text)) continue;
    const k = kindOf(s.text, helpers);
    if (k === "input") watch = { line: s.line, depth: s.depth };
    else if (k === "wait") watch = null;
    else if (k === "read" && watch) {
      if (!MARKER.test(lines[s.line - 1] ?? ""))
        found.push({ line: s.line + 1, after: watch.line + 1 });
    }
  }
  return found;
}
