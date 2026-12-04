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

/** Set by build.mjs: false in the builds `npm run package` makes, true in dev and test builds. */
declare const __KINETIC_STRICT_STRINGS__: boolean | undefined;

/**
 * Strict (throws MessageError) in dev and test builds and under vitest, where the constant is not
 * defined. Lenient in the shipped app: a missing or unusable value prints its placeholder, so the
 * UI keeps working. Read from a build constant, never the environment, so a user cannot change it.
 */
export function strict(): boolean {
  return typeof __KINETIC_STRICT_STRINGS__ === "boolean" ? __KINETIC_STRICT_STRINGS__ : true;
}

/** The value as a number, or null when it is not one ("" and "lots" are not). */
function toNumber(v: string | number): number | null {
  const n = typeof v === "number" ? v : v.trim() === "" ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}

function render(
  nodes: Node[],
  values: Values,
  locale: string,
  pound: number | null,
  pluralLocale: string,
): string {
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
    const v = Object.hasOwn(values, node.name) ? values[node.name] : undefined;
    if (v === undefined) {
      if (strict()) throw new MessageError(`missing value for placeholder "${node.name}"`);
      out += `{${node.name}}`;
      continue;
    }
    if (node.kind === "arg") {
      out += typeof v === "number" ? new Intl.NumberFormat(locale).format(v) : v;
      continue;
    }
    const n = toNumber(v);
    if (n === null) {
      if (strict()) throw new MessageError(`"${node.name}" needs a number, got "${v}"`);
      out += `{${node.name}}`;
    } else if (node.kind === "number") {
      out += new Intl.NumberFormat(locale).format(n);
    } else {
      const branch =
        node.branches.get(`=${n}`) ??
        node.branches.get(new Intl.PluralRules(pluralLocale).select(n)) ??
        (node.branches.get("other") as Node[]);
      out += render(branch, values, locale, n, pluralLocale);
    }
  }
  return out;
}

/**
 * Formats one ICU message. Throws MessageError on bad syntax; in strict builds also on a missing
 * value or a non-number value for `number` or `plural`. Numbers follow `locale`; the plural
 * category follows `pluralLocale` (default `locale`): English words keep English's categories.
 */
export function formatMessage(
  pattern: string,
  values: Values,
  locale: string,
  pluralLocale: string = locale,
): string {
  return render(parse(pattern), values, locale, null, pluralLocale);
}

/** How a placeholder is used: a plain value, a number, or a plural (`checkMessage`). */
export type PlaceholderKind = "arg" | "number" | "plural";

/**
 * Parses a message without formatting it: throws MessageError on bad syntax, else returns the
 * placeholder names in order of first use (quoted braces are text, not placeholders), each name's
 * kinds, and each plural's selectors (`one`, `few`, `=0`...).
 */
export function checkMessage(pattern: string): {
  placeholders: string[];
  kinds: Record<string, PlaceholderKind[]>;
  plurals: { name: string; selectors: string[] }[];
} {
  const kinds = new Map<string, Set<PlaceholderKind>>();
  const plurals: { name: string; selectors: string[] }[] = [];
  const walk = (nodes: Node[]): void => {
    for (const node of nodes) {
      if (node.kind === "text" || node.kind === "pound") continue;
      let set = kinds.get(node.name);
      if (!set) {
        set = new Set();
        kinds.set(node.name, set);
      }
      set.add(node.kind);
      if (node.kind === "plural") {
        plurals.push({ name: node.name, selectors: [...node.branches.keys()] });
        for (const b of node.branches.values()) walk(b);
      }
    }
  };
  walk(parse(pattern));
  return {
    placeholders: [...kinds.keys()],
    kinds: Object.fromEntries([...kinds].map(([name, set]) => [name, [...set].sort()])),
    plurals,
  };
}
