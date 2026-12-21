/**
 * The cascade over static markup, without a window: React's own HTML parsed into elements, a
 * stylesheet into rules, and what an element computes to while some elements are pointed at or
 * pressed. For the look guards that ask "does anything change?" of the real stylesheet and the
 * real components (look-feedback.test.ts, look-narrow.test.ts); layout and inherited custom
 * properties are out of reach. A selector it can't read throws, so a guard never passes on a rule it skipped.
 */
import { stripComments } from "./look-scan.js";

export interface El {
  tag: string;
  attrs: Map<string, string>;
  parent: El | null;
  children: El[];
  /** It holds text of its own. */
  text: boolean;
}

/** The elements the pointer or the keyboard is on (an ancestor of a pointed-at one is too). */
export interface Pointing {
  hover?: ReadonlySet<El>;
  active?: ReadonlySet<El>;
  /** The one that has the keyboard's focus (not its ancestors). */
  focus?: El;
}

const VOID = new Set(["input", "br", "hr", "img", "path", "circle", "rect", "line", "meta"]);

/** The tree of React's static markup (quoted attributes, closed tags). */
export function parseMarkup(html: string): El {
  const root: El = { tag: "#root", attrs: new Map(), parent: null, children: [], text: false };
  let at = root;
  for (const m of html.matchAll(
    /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+/g,
  )) {
    const [whole, close, tag, attrs, self] = m;
    if (tag === undefined) {
      if (whole.trim() !== "") at.text = true;
      continue;
    }
    if (close) {
      if (VOID.has(tag) && at.tag !== tag) continue;
      if (at.tag !== tag || !at.parent) throw new Error(`</${tag}> closes <${at.tag}>`);
      at = at.parent;
      continue;
    }
    const el: El = { tag, attrs: new Map(), parent: at, children: [], text: false };
    for (const a of (attrs ?? "").matchAll(/([\w:-]+)(?:="([^"]*)")?/g))
      el.attrs.set(a[1] as string, a[2] ?? "");
    at.children.push(el);
    if (!self && !VOID.has(tag)) at = el;
    else if (VOID.has(tag) && !self && html.startsWith(`</${tag}>`, m.index + whole.length))
      at = el;
  }
  return root;
}

export const all = (el: El): El[] => [el, ...el.children.flatMap(all)];
export const lineage = (el: El): El[] => (el.parent ? [el, ...lineage(el.parent)] : [el]);
export const classesOf = (el: El): string[] =>
  (el.attrs.get("class") ?? "").split(/\s+/).filter(Boolean);

/** `text` cut at each `sep` outside brackets. */
export function cut(text: string, sep: RegExp): string[] {
  const parts = [""];
  let depth = 0;
  for (const c of text) {
    if ("([".includes(c)) depth++;
    if (")]".includes(c)) depth--;
    if (depth === 0 && sep.test(c)) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}

type Spec = [number, number, number];
type Test = (el: El, on: Pointing) => boolean;
interface Compound {
  test: Test;
  spec: Spec;
  /** How it relates to the compound before it. */
  by: string;
}

const none: Spec = [0, 0, 0];
const add = (a: Spec, b: Spec): Spec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const higher = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const highest = (s: Spec[]) => s.reduce((a, b) => (higher(b, a) > 0 ? b : a), none);

function simple(part: string): { test: Test; spec: Spec } {
  const one: Spec = [0, 1, 0];
  if (part === "*") return { test: () => true, spec: none };
  if (part.startsWith("."))
    return { test: (el) => classesOf(el).includes(part.slice(1)), spec: one };
  if (part.startsWith("#"))
    return { test: (el) => el.attrs.get("id") === part.slice(1), spec: [1, 0, 0] };
  const attr = /^\[([\w-]+)(?:([*^]?=)"([^"]*)")?\]$/.exec(part);
  if (attr) {
    const [, name, op, value] = attr as unknown as [string, string, string?, string?];
    return {
      test: (el) => {
        const v = el.attrs.get(name);
        if (v === undefined) return false;
        if (op === undefined) return true;
        const want = value ?? "";
        return op === "=" ? v === want : op === "^=" ? v.startsWith(want) : v.includes(want);
      },
      spec: one,
    };
  }
  const pseudo = /^:([\w-]+)(?:\(([\s\S]*)\))?$/.exec(part);
  if (!pseudo) {
    if (/^[\w-]+$/.test(part)) return { test: (el) => el.tag === part, spec: [0, 0, 1] };
    throw new Error(`can't read the selector part ${part}`);
  }
  const [, name, arg = ""] = pseudo;
  if (name === "not" || name === "is" || name === "where") {
    const list = cut(arg, /,/).map(complex);
    const any: Test = (el, on) => list.some((c) => matches(el, c, on));
    return {
      test: name === "not" ? (el, on) => !any(el, on) : any,
      spec: name === "where" ? none : highest(list.map(specOf)),
    };
  }
  if (name === "has") {
    // from the element down: a leading > is its child, else anything inside it
    const list = cut(arg, /,/).map((s) => {
      const c = complex(s.replace(/^[>+]\s*/, ""));
      return { lead: /^[>+]/.exec(s)?.[0] ?? " ", c };
    });
    return {
      test: (el, on) =>
        list.some(({ lead, c }) => {
          if (lead === "+") {
            const beside = el.parent?.children ?? [];
            const next = beside[beside.indexOf(el) + 1];
            return next !== undefined && matches(next, c, on);
          }
          return all(el)
            .slice(1)
            .some((d) => matches(d, c, on, lead === ">" ? el : undefined));
        }),
      spec: highest(list.map(({ c }) => specOf(c))),
    };
  }
  const states: Record<string, Test> = {
    hover: (el, on) => on.hover?.has(el) === true,
    active: (el, on) => on.active?.has(el) === true,
    disabled: (el) => el.attrs.has("disabled"),
    root: (el) => el.tag === "html",
    empty: (el) => el.children.length === 0 && !el.text,
    "first-child": (el) => el.parent?.children[0] === el,
    "last-child": (el) => el.parent?.children.at(-1) === el,
    focus: (el, on) => on.focus === el,
    "focus-visible": (el, on) => on.focus === el,
    "focus-within": (el, on) => on.focus !== undefined && lineage(on.focus).includes(el),
  };
  const test = name === undefined ? undefined : states[name];
  if (!test || pseudo[2] !== undefined) throw new Error(`can't read the pseudo-class ${part}`);
  return { test, spec: one };
}

function complex(selector: string): Compound[] {
  const out: Compound[] = [];
  let by = " ";
  for (const word of cut(selector.replace(/\s*([>+~])\s*(?![^([]*[)\]])/g, " $1 "), /\s/)) {
    if (/^[>+~]$/.test(word)) {
      by = word;
      continue;
    }
    const parts = (word.match(
      /^[\w-]+|\*|[.#][\w-]+|\[[^\]]*\]|:[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g,
    ) ?? []) as string[];
    if (parts.join("") !== word) throw new Error(`can't read the selector ${word}`);
    const read = parts.map(simple);
    out.push({
      test: (el, on) => read.every((r) => r.test(el, on)),
      spec: read.map((r) => r.spec).reduce(add, none),
      by,
    });
    by = " ";
  }
  return out;
}

const specOf = (c: Compound[]): Spec => c.map((x) => x.spec).reduce(add, none);

/** `under`: the first compound must be a child of it (a `:has(> …)`). */
function matches(el: El, c: Compound[], on: Pointing, under?: El): boolean {
  const last = c.at(-1);
  if (!last?.test(el, on)) return false;
  const rest = c.slice(0, -1);
  if (rest.length === 0) return under === undefined || el.parent === under;
  if (last.by === ">") return el.parent !== null && matches(el.parent, rest, on, under);
  if (last.by === " ")
    return el.parent !== null && lineage(el.parent).some((p) => matches(p, rest, on, under));
  const beside = el.parent?.children ?? [];
  const before = beside.slice(0, beside.indexOf(el));
  return (last.by === "+" ? before.slice(-1) : before).some((s) => matches(s, rest, on, under));
}

export interface Rule {
  selectors: { read: Compound[]; spec: Spec }[];
  declarations: [prop: string, value: string][];
}

/** A stylesheet's plain rules in order: no @-rules (reduced motion, narrow containers) and no
    pseudo-elements. With `within`, also the rules of the containers it says are at most that wide
    ("42ch"). */
export function rulesOf(css: string, within?: (maxWidth: string) => boolean): Rule[] {
  let text = stripComments(css, "css");
  if (within)
    text = text.replace(
      /@container[^{]*\(max-width:\s*([^)]+)\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g,
      (_, width: string, rules: string) => (within(width) ? rules : ""),
    );
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@")) {
    let end = text.indexOf("{", i);
    const semi = text.indexOf(";", i);
    if (semi >= 0 && semi < end) end = semi;
    else for (let depth = 1; depth > 0; ) depth += { "{": 1, "}": -1 }[text[++end] as string] ?? 0;
    text = text.slice(0, i) + text.slice(end + 1);
  }
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: cut((m[1] as string).replace(/\s+/g, " "), /,/)
      .filter((s) => !s.includes("::"))
      .map(complex)
      .map((read) => ({ read, spec: specOf(read) })),
    declarations: cut(m[2] as string, /;/).flatMap((d) => {
      const at = d.indexOf(":");
      return longhands(
        d.slice(0, at).trim(),
        d
          .slice(at + 1)
          .replace(/\s+/g, " ")
          .trim(),
      );
    }),
  }));
}

/** The shorthands the guards read, as the parts they ask about. */
function longhands(prop: string, value: string): [string, string][] {
  if (prop === "background") {
    const image = /gradient\(|url\(|-hatch/.test(value);
    return [
      ["background-color", image || value === "none" ? "transparent" : value],
      ["background-image", image ? value : "none"],
    ];
  }
  if (prop === "border") {
    const colour = /(var\(--k-(?!line-w)[\w-]+\)|transparent)$/.exec(value)?.[1];
    return [["border-color", colour ?? "transparent"]];
  }
  return [[prop, value]];
}

/** What `el`'s own rules give it (nothing inherited). */
export function declared(el: El, rules: readonly Rule[], on: Pointing): Map<string, string> {
  const won = new Map<string, { value: string; spec: Spec }>();
  for (const r of rules) {
    const hits = r.selectors.filter((s) => matches(el, s.read, on)).map((s) => s.spec);
    if (hits.length === 0) continue;
    const spec = highest(hits);
    for (const [prop, value] of r.declarations) {
      const was = won.get(prop);
      if (!was || higher(spec, was.spec) >= 0) won.set(prop, { value, spec });
    }
  }
  return new Map([...won].map(([prop, w]) => [prop, w.value]));
}
