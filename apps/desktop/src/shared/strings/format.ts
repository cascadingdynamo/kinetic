import type { Values } from "./types.js";

/**
 * A small ICU MessageFormat subset (docs/guide/strings.md):
 * - `{name}`: a value; a number is formatted with the locale's number format.
 * - `{n, number}`: a number in the locale's number format.
 * - `{n, plural, =0 {…} one {…} other {…}}`: `=N` first, then the Intl.PluralRules category, then
 *   `other` (required). `#` in a branch is the number. A plural inside a plural is refused.
 * - Apostrophe quoting: `'{file}'` prints `{file}`, `''` prints `'`, a lone apostrophe stays.
 */

/** A message that does not parse, or a value that is missing or of the wrong kind. */
export class MessageError extends Error {
  override name = "MessageError";
}

type Node =
  | { kind: "text"; value: string }
  | { kind: "arg"; name: string }
  | { kind: "number"; name: string }
  | { kind: "pound" }
  | { kind: "plural"; name: string; branches: Map<string, Node[]> };

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);

class Parser {
  private i = 0;
  constructor(private readonly src: string) {}

  fail(what: string): never {
    throw new MessageError(`${what} at ${this.i} in "${this.src}"`);
  }

  /** The whole message. */
  parseMessage(): Node[] {
    const nodes = this.parseNodes(false);
    if (this.i < this.src.length) this.fail("unbalanced '}'");
    return nodes;
  }

  /** Nodes up to an unquoted `}` (left unread) or the end. */
  private parseNodes(inPlural: boolean): Node[] {
    const nodes: Node[] = [];
    let text = "";
    const flush = () => {
      if (text) nodes.push({ kind: "text", value: text });
      text = "";
    };
    const s = this.src;
    while (this.i < s.length) {
      const c = s[this.i];
      if (c === "'") {
        const next = s[this.i + 1];
        if (next === "'") {
          text += "'";
          this.i += 2;
        } else if (next === "{" || next === "}" || (inPlural && next === "#")) {
          this.i++;
          while (this.i < s.length) {
            if (s[this.i] === "'") {
              if (s[this.i + 1] === "'") {
                text += "'";
                this.i += 2;
                continue;
              }
              this.i++;
              break;
            }
            text += s[this.i++];
          }
        } else {
          text += "'";
          this.i++;
        }
      } else if (c === "{") {
        flush();
        nodes.push(this.parseArg(inPlural));
      } else if (c === "}") {
        break;
      } else if (c === "#" && inPlural) {
        flush();
        nodes.push({ kind: "pound" });
        this.i++;
      } else {
        text += c;
        this.i++;
      }
    }
    flush();
    return nodes;
  }

  private skipSpace(): void {
    while (this.i < this.src.length && /\s/.test(this.src[this.i] as string)) this.i++;
  }

  /** A word up to a space, comma or brace. */
  private word(): string {
    this.skipSpace();
    const start = this.i;
    while (this.i < this.src.length && !/[\s,{}]/.test(this.src[this.i] as string)) this.i++;
    return this.src.slice(start, this.i);
  }

  private expect(ch: string): void {
    this.skipSpace();
    if (this.src[this.i] !== ch) this.fail(`expected '${ch}'`);
    this.i++;
  }

  private parseArg(inPlural: boolean): Node {
    this.i++; // {
    const name = this.word();
    if (!NAME.test(name)) this.fail(`bad placeholder name "${name}"`);
    this.skipSpace();
    if (this.src[this.i] === "}") {
      this.i++;
      return { kind: "arg", name };
    }
    this.expect(",");
    const type = this.word();
    if (type === "number") {
      this.expect("}");
      return { kind: "number", name };
    }
    if (type !== "plural") this.fail(`unsupported argument type "${type}"`);
    if (inPlural) this.fail("a plural inside a plural is not supported");
    this.expect(",");
    const branches = new Map<string, Node[]>();
    for (;;) {
      this.skipSpace();
      if (this.i >= this.src.length) this.fail("unclosed plural");
      if (this.src[this.i] === "}") {
        this.i++;
        break;
      }
      const sel = this.word();
      if (!(CATEGORIES.has(sel) || /^=\d+$/.test(sel))) this.fail(`bad plural selector "${sel}"`);
      if (branches.has(sel)) this.fail(`duplicate plural selector "${sel}"`);
      this.expect("{");
      branches.set(sel, this.parseNodes(true));
      if (this.src[this.i] !== "}") this.fail("unclosed plural branch");
      this.i++;
    }
    if (!branches.has("other")) this.fail(`plural "${name}" has no "other" branch`);
    return { kind: "plural", name, branches };
  }
}

const cache = new Map<string, Node[]>();

function parse(pattern: string): Node[] {
  let nodes = cache.get(pattern);
  if (!nodes) {
    nodes = new Parser(pattern).parseMessage();
    cache.set(pattern, nodes);
  }
  return nodes;
}

/**
 * Lenient outside tests and dev: in the shipped app a missing value prints its placeholder rather
 * than breaking the UI. Strict when NODE_ENV is "test" or "development" (vitest sets "test").
 */
function strict(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env?.NODE_ENV;
  return env === "test" || env === "development";
}

function toNumber(name: string, v: string | number): number {
  const n = typeof v === "number" ? v : v.trim() === "" ? Number.NaN : Number(v);
  if (!Number.isFinite(n)) throw new MessageError(`"${name}" needs a number, got "${v}"`);
  return n;
}

function render(nodes: Node[], values: Values, locale: string, pound: number | null): string {
  let out = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      out += node.value;
      continue;
    }
    if (node.kind === "pound") {
      out += new Intl.NumberFormat(locale).format(pound as number);
      continue;
    }
    if (!Object.hasOwn(values, node.name)) {
      if (strict()) throw new MessageError(`missing value for placeholder "${node.name}"`);
      out += `{${node.name}}`;
      continue;
    }
    const v = values[node.name] as string | number;
    if (node.kind === "arg") {
      out += typeof v === "number" ? new Intl.NumberFormat(locale).format(v) : v;
    } else if (node.kind === "number") {
      out += new Intl.NumberFormat(locale).format(toNumber(node.name, v));
    } else {
      const n = toNumber(node.name, v);
      const branch =
        node.branches.get(`=${n}`) ??
        node.branches.get(new Intl.PluralRules(locale).select(n)) ??
        (node.branches.get("other") as Node[]);
      out += render(branch, values, locale, n);
    }
  }
  return out;
}

/** Formats one ICU message. Throws MessageError on bad syntax, and on a missing value in tests and dev. */
export function formatMessage(pattern: string, values: Values, locale: string): string {
  return render(parse(pattern), values, locale, null);
}
