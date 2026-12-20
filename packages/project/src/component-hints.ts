/**
 * The "make it a prop" hint (M3 spec §13): a fixed value written into a component's code is one
 * each clip can't change. One suggestion per file (`literal-in-draw`) counts them, names the first
 * few and says how to keep one on purpose (#467).
 *
 * Only what someone would plausibly change is named, told by what the code does with it. The rest
 * of a drawing's numbers only place a detail, and naming those buried the ones that matter:
 * - A duration or a speed: a number the clock (`time.frame`, `time.clipFrame`, or a name for one)
 *   is divided or multiplied by.
 * - A count: how often a loop that counts by one or an `Array.from` repeats, from 10 on. Fewer is a
 *   part of the drawing (four legs, five planks), and a loop in steps ends at a place (`x < 1920`).
 * - A main size, and any of the above by name: `fontSize = 120`, `speed = 3`. `width`, `height`
 *   and `radius` only as the whole name: `doorWidth` is a detail of something.
 * - A color that is assigned (`fillStyle = "#fff"`, `accent = "red"`), not one of the many given
 *   to a gradient or a drawing helper; never a transparent or a computed one.
 * - Text given to `fillText` or `strokeText`.
 * Left out of these are the plain numbers (0, 1, 2, halves and quarters), unit factors (100, 180,
 * 255, 360, 1000), hex and exponent forms, and what is nearly 0 or 1.
 *
 * It reads the whole file, not only `draw`: a value counts the same in a helper, so moving code
 * changes nothing. Outside every bracket is the file's top level, where a named constant is the
 * deliberate way to keep a fixed value. Each literal counts once per file, at its first place.
 *
 * A small lexer, not a parser: it never runs or builds the code, so it works on files that don't
 * build too (they get no hints: `bundleComponents` asks only after a clean build).
 */
import { named, type Quoted, quoted, type Sentence, say } from "@kinetic/engine";
import { firstPlaces, type Problem } from "./problems.js";

type TokKind = "num" | "str" | "tpl" | "id" | "punct";

interface Tok {
  kind: TokKind;
  /** The source text (a string's or template's with its quotes). */
  text: string;
  /** A string's value; a template's text before its first `${` (or all of it). */
  value?: string;
  /** A template with `${...}` in it. */
  subst?: boolean;
  /** How many template `${...}` this token is nested in. */
  inTpl: number;
  line: number;
  column: number;
}

const PUNCT3 = ["===", "!==", "...", "**=", "<<=", ">>=", "&&=", "||=", "??="];
const PUNCT2 = ["=>", "?.", "==", "!=", "<=", ">=", "&&", "||", "??", "++", "--", "+=", "-="];
PUNCT2.push("*=", "/=", "%=", "&=", "|=", "^=", "**", "<<", ">>");
/** After these words a `/` starts a regular expression, and a `[` an array (not an index). */
const REGEX_AFTER_WORDS = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new"]);
REGEX_AFTER_WORDS.add("delete").add("void").add("throw").add("instanceof").add("yield");

/** Tokens of a TypeScript or JavaScript source. Unterminated tokens end the scan quietly. */
function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  /** Brace depth inside each open `${`, innermost last. */
  const tplStack: number[] = [];
  /** The head token and start offset of each open template, innermost last. */
  const tplHeads: { tok: Tok; start: number }[] = [];
  const at = (start: number) => ({ line, column: start - lineStart + 1 });
  const newlinesIn = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (src[k] === "\n") {
        line++;
        lineStart = k + 1;
      }
    }
  };
  const push = (kind: TokKind, start: number, end: number, extra: Partial<Tok> = {}) => {
    const pos = at(start);
    toks.push({ kind, text: src.slice(start, end), inTpl: tplStack.length, ...pos, ...extra });
    newlinesIn(start, end);
  };
  /** Reads template text from `start` (just past a backtick or `}`) to its end or next `${`. */
  const templateChunk = (start: number): { end: number; text: string; opens: boolean } => {
    let k = start;
    let text = "";
    while (k < src.length) {
      const c = src[k];
      if (c === "\\") {
        text += src.slice(k, k + 2);
        k += 2;
      } else if (c === "`") return { end: k + 1, text, opens: false };
      else if (c === "$" && src[k + 1] === "{") return { end: k + 2, text, opens: true };
      else {
        text += c;
        k++;
      }
    }
    return { end: k, text, opens: false };
  };
  const regexAllowed = () => {
    const prev = toks[toks.length - 1];
    if (!prev) return true;
    if (prev.kind === "num" || prev.kind === "str" || prev.kind === "tpl") return false;
    if (prev.kind === "id") return REGEX_AFTER_WORDS.has(prev.text);
    return prev.text !== ")" && prev.text !== "]" && prev.text !== "}";
  };

  while (i < src.length) {
    const c = src[i] as string;
    const next = src[i + 1];
    if (c === "\n") {
      line++;
      lineStart = i + 1;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      newlinesIn(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      let k = i + 1;
      let value = "";
      while (k < src.length && src[k] !== c && src[k] !== "\n") {
        if (src[k] === "\\") {
          value += src[k + 1] ?? "";
          k += 2;
        } else value += src[k++];
      }
      push("str", i, Math.min(k + 1, src.length), { value });
      i = k + 1;
    } else if (c === "`") {
      const chunk = templateChunk(i + 1);
      push("tpl", i, chunk.end, { value: chunk.text, subst: chunk.opens });
      if (chunk.opens) {
        tplStack.push(0);
        tplHeads.push({ tok: toks[toks.length - 1] as Tok, start: i });
      }
      i = chunk.end;
    } else if (c === "}" && tplStack.length > 0 && tplStack[tplStack.length - 1] === 0) {
      // the end of a `${...}`: the template goes on
      tplStack.pop();
      const chunk = templateChunk(i + 1);
      newlinesIn(i, chunk.end);
      if (chunk.opens) tplStack.push(0);
      else {
        // the whole template is the head token's text, as written
        const head = tplHeads.pop();
        if (head) head.tok.text = src.slice(head.start, chunk.end);
      }
      i = chunk.end;
    } else if (/[0-9]/.test(c) || (c === "." && next !== undefined && /[0-9]/.test(next))) {
      const m =
        /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?)n?/.exec(
          src.slice(i),
        );
      const len = Math.max(1, m?.[0].length ?? 1);
      push("num", i, i + len);
      i += len;
    } else if (/[\p{ID_Start}$_]/u.test(c)) {
      const m = /^[\p{ID_Continue}$‌‍]+/u.exec(src.slice(i));
      const len = m?.[0].length ?? 1;
      push("id", i, i + len);
      i += len;
    } else if (c === "/" && regexAllowed()) {
      let k = i + 1;
      let inClass = false;
      while (k < src.length && src[k] !== "\n") {
        const r = src[k];
        if (r === "\\") k++;
        else if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) break;
        k++;
      }
      k++;
      while (k < src.length && /[a-z]/.test(src[k] as string)) k++;
      i = k; // a regular expression is never a hint
    } else {
      const three = src.slice(i, i + 3);
      const two = src.slice(i, i + 2);
      const len = PUNCT3.includes(three) ? 3 : PUNCT2.includes(two) ? 2 : 1;
      if (tplStack.length > 0) {
        const top = tplStack.length - 1;
        if (c === "{") tplStack[top] = (tplStack[top] as number) + 1;
        else if (c === "}") tplStack[top] = (tplStack[top] as number) - 1;
      }
      push("punct", i, i + len);
      i += len;
    }
  }
  return toks;
}

/** The index of the bracket that closes the one at `open`, or -1. */
function closing(toks: Tok[], open: number): number {
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };
  const o = toks[open]?.text as string;
  const c = pairs[o];
  let depth = 0;
  for (let k = open; k < toks.length; k++) {
    const t = toks[k] as Tok;
    if (t.kind !== "punct") continue;
    if (o === "<" && t.text === "=>") continue;
    if (t.text === o) depth++;
    else if (t.text === c) {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/** `defineComponent(...)`'s `name`. */
function componentName(toks: Tok[]): string | undefined {
  const call = toks.findIndex(
    (t, k) =>
      t.kind === "id" &&
      t.text === "defineComponent" &&
      (toks[k + 1]?.text === "(" || toks[k + 1]?.text === "<"),
  );
  if (call === -1) return undefined;
  let k = call + 1;
  if (toks[k]?.text === "<") k = closing(toks, k) + 1;
  if (k === 0 || toks[k]?.text !== "(" || toks[k + 1]?.text !== "{") return undefined;
  const end = closing(toks, k + 1);
  let depth = 0;
  for (let j = k + 1; j < end; j++) {
    const t = toks[j] as Tok;
    if (t.kind === "punct" && "([{".includes(t.text)) depth++;
    else if (t.kind === "punct" && ")]}".includes(t.text)) depth--;
    else if (depth === 1 && t.text === "name" && toks[j + 1]?.text === ":")
      return toks[j + 2]?.kind === "str" ? toks[j + 2]?.value : undefined;
  }
  return undefined;
}

const NAMED_COLORS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue " +
    "blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk " +
    "crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki " +
    "darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
    "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue " +
    "dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite " +
    "gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki " +
    "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
    "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen " +
    "lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen " +
    "magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
    "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream " +
    "mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
    "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum " +
    "powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown " +
    "seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen " +
    "steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
  ).split(" "),
);
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FN_COLOR = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;

/** Whether a string's whole value is a CSS color someone would tune. */
function isColor(value: string): boolean {
  const v = value.trim();
  if (NAMED_COLORS.has(v.toLowerCase())) return true;
  if (HEX_COLOR.test(v)) {
    const hex = v.slice(1);
    const alpha = hex.length === 4 ? hex[3] : hex.length === 8 ? hex.slice(6) : undefined;
    return alpha === undefined || !/^0+$/.test(alpha);
  }
  if (FN_COLOR.test(v) && v.endsWith(")")) {
    const parts = v
      .slice(v.indexOf("(") + 1, -1)
      .split(/[\s,/]+/)
      .filter(Boolean);
    const last = parts.length === 4 ? parts[3] : undefined;
    return last === undefined || Number.parseFloat(last) !== 0;
  }
  return false;
}

/** Whether a number is the arithmetic of drawing rather than a setting. */
function isPlainNumber(text: string): boolean {
  const n = Math.abs(Number(text.replace(/_/g, "").replace(/n$/, "")));
  return Number.isFinite(n) && n <= 2 && Number.isInteger(n * 4);
}

/** A number written in hex, binary, octal or with an exponent: never a value someone tunes. */
const NOTATION = /^0[xXbBoO]|^[0-9_.]*[eE]/;

/** Under 0.01 (an epsilon) or between 0.99 and 1 (a clamp just short of the end). */
function isTiny(text: string): boolean {
  const n = Math.abs(Number(text.replace(/_/g, "")));
  return (n > 0 && n < 0.01) || (n > 0.99 && n < 1);
}

/** Percent, degrees (half and whole turns), a color channel's 0-255, milliseconds. */
const UNIT_FACTORS = new Set([100, 180, 255, 360, 1000]);

const isSetting = (text: string) =>
  !isPlainNumber(text) && !NOTATION.test(text) && !isTiny(text) && !UNIT_FACTORS.has(Number(text));

/** The last word of a name that says it holds a duration, a speed, a count or a size. */
const SETTING_WORD =
  /^(?:duration|delay|frames|seconds|stagger|interval|period|speed|rate|velocity|count|total|size|scale)$/;
/** Names of a size that say it only alone: `doorWidth` is a detail of something. */
const SETTING_NAME = /^(?:width|height|radius)$/;

const namesSetting = (name: string) =>
  SETTING_NAME.test(name) ||
  SETTING_WORD.test(
    name
      .split(/[_$]|(?<=[a-z0-9])(?=[A-Z])/)
      .at(-1)
      ?.toLowerCase() ?? "",
  );

/** The `=` that sets what the value at `k` is a part of, with no bracket between; else -1. */
function setAt(toks: Tok[], k: number): number {
  for (let j = k - 1; j >= 0; j--) {
    const { kind, text } = toks[j] as Tok;
    if (text === "=") return j;
    if (kind === "punct" && /^[;,()[\]{}]$|^=>$/.test(text)) return -1;
  }
  return -1;
}

/** The name that the value at `k` is given to: `size = 4`, `size: number = 4`, `size = -4`,
    `size = big ? 4 : 3`. */
function assignedTo(toks: Tok[], k: number): string | undefined {
  const before = toks[k - 1]?.text === "-" ? k - 2 : k - 1;
  const eq = /^[?:]$/.test(toks[before]?.text ?? "") ? setAt(toks, before) : before;
  if (toks[eq]?.text !== "=") return undefined;
  const name = toks[eq - 2]?.text === ":" ? toks[eq - 3] : toks[eq - 1];
  return name?.kind === "id" ? name.text : undefined;
}

/** How often something repeats: `i < 24` in the header of a `for` that counts by one (`counts`),
    `{ length: 24 }`. */
const isCount = (toks: Tok[], k: number, counts: boolean) =>
  Number((toks[k] as Tok).text) >= 10 &&
  ((counts && /^<=?$/.test(toks[k - 1]?.text ?? "")) ||
    (toks[k - 1]?.text === ":" && toks[k - 2]?.text === "length"));

const CLOCK = /^(?:frame|clipFrame)$/;

/** The token after the clock at `k`, or after the `/ time.fps` that makes seconds of it. */
function afterClock(toks: Tok[], k: number): number {
  if (toks[k + 1]?.text !== "/") return k + 1;
  let j = k + 2;
  while (toks[j + 1]?.text === ".") j += 2;
  return toks[j]?.text === "fps" ? j + 1 : k + 1;
}

/** Whether `k` is the name in `Math.max` or `Math.min`, which only keep the clock in bounds. */
const isBound = (toks: Tok[], k: number) =>
  /^(?:max|min)$/.test(toks[k]?.text ?? "") && toks[k - 2]?.text === "Math";

/** Whether the clock that ends before `k` is still a time at the end of what it is in: something may
    be added to it, but dividing or comparing it makes another value of it. */
function staysTime(toks: Tok[], k: number): boolean {
  if (/^[*/%([]$/.test(toks[k]?.text ?? "")) return false;
  for (let j = k; j < toks.length; j++) {
    const { kind, text } = toks[j] as Tok;
    if (text === "(" || text === "[") {
      j = closing(toks, j);
      if (j === -1) return false;
    } else if (kind === "punct" && !/^[.+*/%-]$/.test(text)) return /^[;,)}]$/.test(text);
  }
  return true;
}

/** For each token, the bracket it is in (-1: none), and for each bracket, where it closes. */
function nesting(toks: Tok[]): { inside: number[]; end: Map<number, number> } {
  const open = [-1];
  const end = new Map([[-1, toks.length]]);
  const inside = toks.map((t, k) => {
    if (t.kind === "punct" && ")]}".includes(t.text) && open.length > 1)
      end.set(open.pop() as number, k);
    const at = open.at(-1) as number;
    if (t.kind === "punct" && "([{".includes(t.text)) open.push(k);
    return at;
  });
  return { inside, end };
}

/** Where each name is given a value or is a parameter. */
function declarations(toks: Tok[], { inside, end }: ReturnType<typeof nesting>) {
  const textAt = (k: number) => toks[k]?.text ?? "";
  const isParams = (open: number) => {
    const after = textAt((end.get(open) ?? toks.length) + 1);
    const named = toks[open - 1]?.kind === "id";
    return (
      textAt(open) === "(" &&
      (textAt(open - 1) === "function" ||
        textAt(open - 2) === "function" ||
        after === "=>" ||
        (after === ":" && !named) ||
        (after === "{" && named && !/^(?:if|for|while|switch)$/.test(textAt(open - 1))))
    );
  };
  /** The brackets in which a name is a new one: parameters and `{ a } =`, those inside them too. */
  const binds = new Map([[-1, false]]);
  const found = new Map<string, number[]>();
  toks.forEach((t, k) => {
    const at = inside[k] as number;
    if (end.has(k))
      binds.set(
        k,
        binds.get(at) === true || isParams(k) || textAt((end.get(k) as number) + 1) === "=",
      );
    if (t.kind !== "id") return;
    if (
      binds.get(at) ||
      /^(?:=|=>)$/.test(textAt(k + 1)) ||
      /^(?:const|let|var)$/.test(textAt(k - 1))
    )
      found.set(t.text, [...(found.get(t.text) ?? []), k]);
  });
  return found;
}

/** Whether the token at an index is the clock. */
type IsClock = (k: number) => boolean;

/** What this file calls the clock: `frame`, `clipFrame`, `f` (Kinetic's own examples' name) and
    each name it gives one of them (`now = time.clipFrame - 10`, `t = time.frame / time.fps`,
    `since = Math.max(0, time.frame - 5)`, `{ frame: n } = time`), that one only in the brackets
    that declare it, and not if the name is declared again in them (a helper's own `t`).
    shortcut: a helper's parameter of another name isn't known; follow the calls if that matters. */
function clocks(toks: Tok[]): IsClock {
  const textAt = (k: number) => toks[k]?.text ?? "";
  const nested = nesting(toks);
  const declared = declarations(toks, nested);
  /** The brackets in which each name is the clock. */
  const scopes = new Map<string, [from: number, to: number][]>();
  /** The name at `k` is the clock in the bracket `from`. */
  const add = (k: number, from: number) => {
    const to = nested.end.get(from) ?? toks.length;
    const name = textAt(k);
    if (!declared.get(name)?.every((d) => d === k || d < from || d > to)) return;
    scopes.set(name, [...(scopes.get(name) ?? []), [from, to]]);
  };
  const isClock: IsClock = (k) => {
    const t = toks[k];
    if (t?.kind !== "id") return false;
    if (CLOCK.test(t.text) || t.text === "f") return true;
    if (textAt(k - 1) === ".") return false;
    return scopes.get(t.text)?.some(([from, to]) => from < k && k < to) === true;
  };
  toks.forEach((t, k) => {
    if (!isClock(k) || (t.text === "f" && textAt(k - 1) === ".")) return;
    if (CLOCK.test(t.text) && textAt(k + 1) === ":" && /^[{,]$/.test(textAt(k - 1))) {
      const end = toks.findIndex((x, n) => n > k && x.text === "}");
      const name = toks[k + 2];
      if (name?.kind === "id" && /^[,}]$/.test(textAt(k + 3)) && textAt(end + 1) === "=")
        add(k + 2, nested.inside[nested.inside[k] as number] ?? -1);
      return;
    }
    if (!staysTime(toks, afterClock(toks, k))) return;
    let j = k - 1;
    // one of several values, until the bracket that holds them turns out to be a bound's
    let listed = false;
    for (; j >= 0; j--) {
      const { kind, text } = toks[j] as Tok;
      if (kind === "id" || kind === "num" || /^[.+-]$/.test(text)) continue;
      if (text === ",") listed = true;
      else if (text === "(" && isBound(toks, j - 1)) {
        if (!staysTime(toks, closing(toks, j) + 1)) return;
        listed = false;
      } else break;
    }
    const name = textAt(j) === "=" && !listed ? toks[j - 1] : undefined;
    if (name?.kind === "id") add(j - 1, nested.inside[j - 1] as number);
  });
  return isClock;
}

/** Whether the clock is multiplied or divided by the number at `k`, alone or in brackets:
    `f / 12`, `0.3 * time.frame`, `(f - start) / 12`, `Math.max(0, f - 5) / 12`. */
function scalesClock(toks: Tok[], k: number, isClock: IsClock): boolean {
  if (toks[k - 1]?.text === "*" || toks[k - 1]?.text === "/") {
    if (isClock(k - 2)) return true;
    // a bracket's own level only, and not a call: `wave(f) * 3` scales something else
    let depth = 0;
    let found = false;
    for (let j = k - 2; j >= 0; j--) {
      const { text } = toks[j] as Tok;
      if (text === ")") depth++;
      else if (text === "(") depth--;
      if (depth === 0) {
        const called = toks[j - 1];
        const plain = called?.kind !== "id" || REGEX_AFTER_WORDS.has(called.text);
        if (found && (plain || isBound(toks, j - 1))) return true;
        break;
      }
      found ||= depth === 1 && isClock(j) && /^[-+)]$/.test(toks[afterClock(toks, j)]?.text ?? "");
    }
  }
  if (toks[k + 1]?.text !== "*") return false;
  // `3 * time.clipFrame`: to the end of the member's path
  let j = k + 2;
  while (toks[j + 1]?.text === ".") j += 2;
  return isClock(j);
}

/** Whether the color at `k` is what a name or a style is set to, a choice between two too. */
const isAssigned = (toks: Tok[], k: number) => toks[setAt(toks, k) - 1]?.kind === "id";

export type LiteralKind = "color" | "text" | "number";

export interface LiteralHint {
  kind: LiteralKind;
  /** The literal as written in the source. */
  literal: string;
  line: number;
  column: number;
}

/** The fixed values of a file that look like settings, and its component's name. */
export function drawLiterals(source: string): {
  component: string | undefined;
  hints: LiteralHint[];
} {
  const toks = lex(source);
  const isClock = clocks(toks);
  const hints = new Map<string, LiteralHint>();
  /** Each open bracket: whether it is the header of a `for` that counts by one. */
  const open: boolean[] = [];
  toks.forEach((t, k) => {
    const prev = toks[k - 1];
    if (t.kind === "punct") {
      if ("([{".includes(t.text))
        open.push(
          t.text === "(" &&
            prev?.text === "for" &&
            toks.slice(k, closing(toks, k)).some((x) => x.text === "++"),
        );
      else if (")]}".includes(t.text)) open.pop();
      return;
    }
    if (open.length === 0) return;
    let kind: LiteralKind | undefined;
    if (t.inTpl > 0) return;
    if (t.kind === "num") {
      const name = assignedTo(toks, k);
      if (
        isSetting(t.text) &&
        ((name !== undefined && namesSetting(name)) ||
          isCount(toks, k, open.at(-1) === true) ||
          scalesClock(toks, k, isClock))
      )
        kind = "number";
    } else if (t.kind === "str" || (t.kind === "tpl" && !t.subst)) {
      if (isColor(t.value ?? "")) kind = isAssigned(toks, k) ? "color" : undefined;
      else if (
        prev?.text === "(" &&
        /^(?:fill|stroke)Text$/.test(toks[k - 2]?.text ?? "") &&
        toks[k - 3]?.text === "." &&
        toks[k + 1]?.text === "," &&
        t.value?.trim()
      )
        kind = "text";
    }
    const key = `${kind}:${t.text}`;
    if (kind && !hints.has(key))
      hints.set(key, { kind, literal: t.text, line: t.line, column: t.column });
  });
  return { component: componentName(toks), hints: [...hints.values()] };
}

const MAX_LITERAL = 40;
const short = (text: string) =>
  text.length <= MAX_LITERAL
    ? text
    : `${text.slice(0, MAX_LITERAL - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;

/** The one line about a file's fixed values: how many, the first few, and what to do with them. */
/** A literal of the code as a sentence names it: a number as it is, text in quotes. */
const literalText = (literal: string): Quoted | number => {
  if (/^-?\d+(\.\d+)?$/.test(literal)) return Number(literal);
  const text = /^(["'`]).*\1$/s.test(literal) ? literal.slice(1, -1) : literal;
  return quoted(short(text));
};

export function literalHintMessage(
  name: string,
  hints: readonly Pick<LiteralHint, "literal" | "line">[],
): Sentence {
  const one = hints.length === 1;
  const listed = firstPlaces(hints.map((h) => say`${literalText(h.literal)} (line ${h.line})`));
  return say`${named(name)} has ${hints.length} fixed value${one ? "" : "s"} clips can't change: ${listed}. Make ${one ? "it" : "each"} a prop, or keep it as a named constant at the top of the file`;
}

/**
 * The "make it a prop" suggestion about one code file (`file` as the problems name it, such as
 * `components/Title.ts`), or none. It is about the component's `name`, else the file's own name; a
 * file the components share (`components/lib/draw.ts`) by its place in the components folder.
 */
export function componentHints(source: string, file: string): Problem[] {
  const { component, hints } = drawLiterals(source);
  const [first] = hints;
  if (!first) return [];
  const inFolder = file.replace(/^components\//, "");
  const name = component ?? (inFolder.includes("/") ? inFolder : inFolder.replace(/\.[^.]+$/, ""));
  return [
    {
      severity: "suggestion",
      code: "literal-in-draw",
      message: literalHintMessage(name, hints),
      path: [],
      file,
      line: first.line,
      column: first.column,
      places: hints.map(({ kind, literal, line, column }) => ({
        what: `${kind} ${short(literal)}`,
        line,
        column,
      })),
    },
  ];
}
