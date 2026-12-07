/**
 * The "make it a prop" hint (M3 spec §13): a fixed color, drawn text or number written into a
 * component's `draw` is a value each clip can't change. Each one becomes a suggestion-level
 * problem (`literal-in-draw`) naming the literal, the component and the prop to make.
 *
 * Light on purpose, tuned with real agent use. What is left out, and why:
 * - The arithmetic of drawing, not settings: 0, 1, 2 (either sign) and simple fractions (halves
 *   and quarters up to 2, `1 / 3`, `3 / 4`); numbers inside a `Math.*()` call and a Math constant's
 *   divisor or multiplier (`Math.PI / 180`, `Math.PI / 4`); numbers written in hex, binary, octal
 *   or with an exponent (`0x1f`, `1e-3`: no one writes a tunable value that way); a unit factor
 *   (100, 180, 255, 360, 1000) multiplied or divided by something (percent, degrees, a color
 *   channel, milliseconds); tiny epsilons (under 0.01) and near-1 clamps (between 0.99 and 1).
 * - Strings other than colors and the text given to `fillText` / `strokeText` (canvas modes such
 *   as "center", easing names, comparisons): not values a person tunes.
 * - Comments; literals inside `p.*()` calls (prop defaults), `for (...)` headers, index brackets
 *   (`a[3]`), `.random(...)` seeds and template literals (`${...}` code and `330px` text alike),
 *   except a template that starts as a color and keeps a fixed channel in its own text
 *   (`rgba(255, 90, 54, ${a})`; not `rgb(${c}, ${c}, ${c})`, whose channels are all computed).
 * - Fully transparent colors ("transparent", `rgba(0,0,0,0)`, `#0000`): a technical end point.
 * - Anything outside `draw`: a named constant at the module's top level is the deliberate way to
 *   keep a fixed value (the Example project's components do so).
 * Each literal is reported once per component, at its first place.
 *
 * A small lexer, not a parser: it never runs or builds the code, so it works on files that don't
 * build too (they get no hints: `bundleComponents` asks only after a clean build).
 */
import type { Problem } from "./problems.js";

type TokKind = "num" | "str" | "tpl" | "id" | "punct";

interface Tok {
  kind: TokKind;
  /** The source text (a string's or template's with its quotes). */
  text: string;
  /** A string's value; a template's text before its first `${` (or all of it). */
  value?: string;
  /** A template with `${...}` in it. */
  subst?: boolean;
  /** A template's own text, every `${...}` left out. */
  fixed?: string;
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
      push("tpl", i, chunk.end, { value: chunk.text, subst: chunk.opens, fixed: chunk.text });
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
      const open = tplHeads[tplHeads.length - 1];
      if (open) open.tok.fixed = (open.tok.fixed ?? "") + chunk.text;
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

interface ComponentCode {
  name: string | undefined;
  /** Token range of the draw body, inside its braces. */
  body: [number, number] | undefined;
}

/** Finds `defineComponent(...)`'s `name` and `draw` body in the tokens. */
function findComponent(toks: Tok[]): ComponentCode {
  const call = toks.findIndex(
    (t, k) =>
      t.kind === "id" &&
      t.text === "defineComponent" &&
      (toks[k + 1]?.text === "(" || toks[k + 1]?.text === "<"),
  );
  if (call === -1) return { name: undefined, body: undefined };
  let k = call + 1;
  if (toks[k]?.text === "<") k = closing(toks, k) + 1;
  if (k === 0 || toks[k]?.text !== "(" || toks[k + 1]?.text !== "{") {
    return { name: undefined, body: undefined };
  }
  const objOpen = k + 1;
  const objClose = closing(toks, objOpen);
  let name: string | undefined;
  let body: [number, number] | undefined;
  let depth = 0;
  for (let j = objOpen; j < objClose; j++) {
    const t = toks[j] as Tok;
    if (t.kind === "punct" && "([{".includes(t.text)) depth++;
    else if (t.kind === "punct" && ")]}".includes(t.text)) depth--;
    if (depth !== 1 || t.kind !== "id") continue;
    const after = toks[j + 1];
    if (t.text === "name" && after?.text === ":" && toks[j + 2]?.kind === "str") {
      name = toks[j + 2]?.value;
    }
    if (t.text !== "draw" || body) continue;
    // draw(...) { }, draw: function (...) { }, draw: (...) => { }
    let p = j + 1;
    if (after?.text === ":") {
      p = j + 2;
      if (toks[p]?.text === "function") p++;
    }
    if (toks[p]?.text !== "(") continue;
    let q = closing(toks, p) + 1;
    if (toks[q]?.text === ":") {
      // a return type: skip to the body's brace or the arrow
      while (q < objClose && toks[q]?.text !== "{" && toks[q]?.text !== "=>") q++;
    }
    if (toks[q]?.text === "=>") q++;
    if (toks[q]?.text !== "{") continue;
    const end = closing(toks, q);
    if (end !== -1) body = [q + 1, end];
  }
  return { name, body };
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

/** `Math.PI`, `Math.E` and the other Math constants, as the tokens from `at`. */
const isMathConstant = (toks: Tok[], at: number) =>
  toks[at - 2]?.text === "Math" &&
  toks[at - 1]?.text === "." &&
  /^[A-Z][A-Z0-9_]*$/.test(toks[at]?.text ?? "");

const MUL_DIV = new Set(["*", "/", "*=", "/="]);

/** The token at `k` is multiplied or divided by what is next to it (either side). */
const isFactor = (toks: Tok[], k: number) =>
  MUL_DIV.has(toks[k - 1]?.text ?? "") || MUL_DIV.has(toks[k + 1]?.text ?? "");

/** Percent, degrees (half and whole turns), a color channel's 0-255, milliseconds. */
const UNIT_FACTORS = new Set([100, 180, 255, 360, 1000]);

/**
 * Whether the number at `k` converts rather than sets: a Math constant's divisor or multiplier
 * (`Math.PI / 180`, `2.5 * Math.PI`), or a unit factor multiplied or divided by anything.
 */
function isConversion(toks: Tok[], k: number): boolean {
  if (MUL_DIV.has(toks[k - 1]?.text ?? "") && isMathConstant(toks, k - 2)) return true;
  if (MUL_DIV.has(toks[k + 1]?.text ?? "") && isMathConstant(toks, k + 4)) return true;
  return isFactor(toks, k) && UNIT_FACTORS.has(Number((toks[k] as Tok).text));
}

/** `n / d` with whole numbers 1 ≤ n < d ≤ 4 (one third, three quarters). */
function inSimpleFraction(toks: Tok[], k: number): boolean {
  const small = (t: Tok | undefined) =>
    t?.kind === "num" && /^[1-4]$/.test(t.text) ? Number(t.text) : undefined;
  const me = small(toks[k]);
  if (me === undefined) return false;
  const d = toks[k + 1]?.text === "/" ? small(toks[k + 2]) : undefined;
  if (d !== undefined && me < d) return true;
  const n = toks[k - 1]?.text === "/" ? small(toks[k - 2]) : undefined;
  return n !== undefined && n < me;
}

type Frame = { quiet: boolean; textArgOf: boolean; argIndex: number };

export type LiteralKind = "color" | "text" | "number";

export interface LiteralHint {
  kind: LiteralKind;
  /** The literal as written in the source. */
  literal: string;
  line: number;
  column: number;
}

/** The literals in a component's `draw` that look like settings, and the component's name. */
export function drawLiterals(source: string): {
  component: string | undefined;
  hints: LiteralHint[];
} {
  const toks = lex(source);
  const { name, body } = findComponent(toks);
  if (!body) return { component: name, hints: [] };
  const hints: LiteralHint[] = [];
  const seen = new Set<string>();
  const stack: Frame[] = [];
  const quiet = () => stack.some((f) => f.quiet);
  const hint = (kind: LiteralKind, t: Tok) => {
    const key = `${kind}:${t.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    hints.push({ kind, literal: t.text, line: t.line, column: t.column });
  };
  for (let k = body[0]; k < body[1]; k++) {
    const t = toks[k] as Tok;
    const prev = toks[k - 1];
    if (t.kind === "punct" && "([{".includes(t.text)) {
      const callee = prev?.kind === "id" ? prev.text : "";
      const owner =
        toks[k - 3]?.kind === "id" && toks[k - 2]?.text === "." ? toks[k - 3]?.text : "";
      const isIndex =
        t.text === "[" &&
        ((prev?.kind === "id" && !REGEX_AFTER_WORDS.has(prev.text)) ||
          prev?.text === ")" ||
          prev?.text === "]" ||
          prev?.text === "?.");
      const isFor = t.text === "(" && callee === "for";
      const isProp = t.text === "(" && owner === "p" && toks[k - 2]?.text === ".";
      const isSeed = t.text === "(" && callee === "random" && toks[k - 2]?.text === ".";
      const isMath = t.text === "(" && owner === "Math" && toks[k - 2]?.text === ".";
      const isDrawnText =
        t.text === "(" &&
        (callee === "fillText" || callee === "strokeText") &&
        toks[k - 2]?.text === ".";
      stack.push({
        quiet: isIndex || isFor || isProp || isSeed || isMath,
        textArgOf: isDrawnText,
        argIndex: 0,
      });
      continue;
    }
    if (t.kind === "punct" && ")]}".includes(t.text)) {
      stack.pop();
      continue;
    }
    const top = stack[stack.length - 1];
    if (t.kind === "punct" && t.text === "," && top) {
      top.argIndex++;
      continue;
    }
    if (quiet()) continue;
    if (t.kind === "num") {
      if (t.inTpl > 0 || isPlainNumber(t.text) || inSimpleFraction(toks, k)) continue;
      if (NOTATION.test(t.text) || isTiny(t.text) || isConversion(toks, k)) continue;
      hint("number", t);
    } else if (t.kind === "str" || (t.kind === "tpl" && !t.subst)) {
      if (t.inTpl > 0) continue;
      const value = t.value ?? "";
      if (isColor(value)) hint("color", t);
      else if (
        top?.textArgOf &&
        top.argIndex === 0 &&
        prev?.text === "(" &&
        toks[k + 1]?.text === "," &&
        value.trim() !== ""
      ) {
        hint("text", t);
      }
    } else if (t.kind === "tpl" && t.inTpl === 0) {
      const head = (t.value ?? "").trim();
      // a function color is fixed only when its own text keeps a channel: `rgba(255, 90, 54, ${a})`
      const fixedChannel = /\d/.test((t.fixed ?? head).slice(head.indexOf("(") + 1));
      if ((FN_COLOR.test(head) && fixedChannel) || /^#[0-9a-f]{2,}/i.test(head)) hint("color", t);
    }
  }
  return { component: name, hints };
}

const PROP_MAKER: Record<LiteralKind, string> = {
  color: "p.color()",
  text: "p.text()",
  number: "p.number()",
};

/** The finding's words: the literal, the component, the fix and what it gives. */
export function literalHintMessage(
  component: string,
  h: Pick<LiteralHint, "kind" | "literal">,
): string {
  return `${component}'s draw uses the fixed ${h.kind} ${h.literal}. Make it a prop with ${PROP_MAKER[h.kind]} so each clip can set it in the Inspector`;
}

/**
 * The "make it a prop" problems of one component file (`file` as the problems name it, such as
 * `components/Title.ts`). The component is named by its `name`, else by the file's own name.
 */
export function componentHints(source: string, file: string): Problem[] {
  const { component, hints } = drawLiterals(source);
  const fallback = (file.split("/").pop() ?? file).replace(/\.[^.]+$/, "");
  const name = component ?? fallback;
  return hints.map((h) => ({
    severity: "suggestion",
    code: "literal-in-draw",
    message: literalHintMessage(name, h),
    path: [],
    file,
    line: h.line,
    column: h.column,
  }));
}
