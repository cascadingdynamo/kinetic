/**
 * The code views' look, from the design tokens only: one map (`CODE_THEME`) and one highlight
 * table (`CODE_HIGHLIGHT`), both plain data so a unit test can check every value is a token. The
 * surfaces are `--k-code-*` and the syntax colours `--k-syntax-*` (look/tokens.css): a new look
 * for the viewer or the editor changes a token, never a second theme here.
 *
 * No content shifts: the line numbers keep the width of five digits from the first line, the
 * scroll bar's gutter is always kept, and a panel CodeMirror opens at the bottom lies over the
 * last lines instead of shrinking the view.
 */
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { type Tag, tags } from "@lezer/highlight";

/** CodeMirror's theme spec: selectors (`&` is the editor) to style properties. */
export const CODE_THEME: Record<string, Record<string, string>> = {
  "&": {
    color: "var(--k-code-text)",
    backgroundColor: "var(--k-code-bg)",
    fontFamily: "var(--k-font-mono)",
    fontSize: "var(--k-text-md)",
    height: "100%",
  },
  // the viewer's surface (C1 look pick): the same map, its own tone token
  '&[data-mode="read"]': { backgroundColor: "var(--k-code-read-bg)" },
  // the focus ring is the app's, on the whole view, for the keyboard only
  "&.cm-focused": { outline: "none" },
  "&:has(.cm-content:focus-visible)": {
    outline: "var(--k-focus)",
    outlineOffset: "calc(var(--k-focus-offset) * -1)",
  },
  ".cm-content:focus-visible": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "var(--k-leading)",
    scrollbarGutter: "stable",
  },
  ".cm-content": { caretColor: "var(--k-code-text)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--k-code-text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { backgroundColor: "var(--k-code-selection)" },
  ".cm-content ::selection": { backgroundColor: "var(--k-code-selection)" },
  ".cm-activeLine": { backgroundColor: "var(--k-code-line-active)" },
  ".cm-gutters": {
    backgroundColor: "var(--k-code-bg)",
    color: "var(--k-code-gutter)",
    border: "none",
    borderRight: "var(--k-line-w) solid var(--k-line)",
  },
  '&[data-mode="read"] .cm-gutters': { backgroundColor: "var(--k-code-read-bg)" },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--k-code-line-active)",
    color: "var(--k-dim)",
  },
  // five digits wide from the start: a file growing past 9, 99 or 999 lines never moves the text
  // (its box includes its padding, so the padding is set here and counted in)
  ".cm-lineNumbers .cm-gutterElement": {
    minWidth: "calc(5ch + var(--k-space-3))",
    padding: "0 var(--k-space-1) 0 var(--k-space-2)",
  },
  // Ring the number, including on the active line. The padding extends into
  // the gutter's reserved space, keeping the number and the code in place.
  ".cm-lineNumbers .cm-codeError": {
    color: "var(--k-syntax-invalid)",
    outline: "var(--k-line-w) solid var(--k-syntax-invalid)",
    borderRadius: "var(--k-radius-sm)",
    padding: "0 var(--k-space-1)",
    margin: "0 calc(-1 * var(--k-space-1))",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--k-panel-2)",
    border: "none",
    color: "var(--k-dim)",
  },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "var(--k-press)",
    outline: "var(--k-line-w) solid var(--k-line-strong)",
  },
  // CodeMirror's own colours for the rest, from the tokens too (its base theme has literals)
  ".cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "transparent",
    color: "var(--k-syntax-invalid)",
    outline: "var(--k-line-w) solid var(--k-syntax-invalid)",
  },
  // an invisible character shown (a leading BOM, a control character)
  ".cm-specialChar": { color: "var(--k-syntax-invalid)" },
  ".cm-tooltip": {
    backgroundColor: "var(--k-raised)",
    color: "var(--k-text)",
    border: "var(--k-line-w) solid var(--k-line)",
  },
  ".cm-placeholder": { color: "var(--k-faint)" },
  ".cm-panels": { backgroundColor: "var(--k-raised)", color: "var(--k-text)" },
  // a bottom panel lies over the last lines: the text above never moves
  ".cm-panels.cm-panels-bottom": {
    position: "absolute",
    left: "0",
    right: "0",
    bottom: "0",
    borderTop: "var(--k-line-w) solid var(--k-line)",
  },
};

/** Syntax colours by Lezer tag name (`tags.<name>`, or `fn(name)` for `tags.function(...)`). */
export const CODE_HIGHLIGHT: readonly { tags: readonly string[]; style: Record<string, string> }[] =
  [
    {
      tags: ["keyword", "modifier", "operatorKeyword", "controlKeyword"],
      style: { color: "var(--k-syntax-keyword)" },
    },
    { tags: ["string", "special(string)", "regexp"], style: { color: "var(--k-syntax-string)" } },
    { tags: ["number", "bool", "null"], style: { color: "var(--k-syntax-number)" } },
    {
      tags: ["comment", "lineComment", "blockComment"],
      style: { color: "var(--k-syntax-comment)", fontStyle: "italic" },
    },
    { tags: ["typeName", "className"], style: { color: "var(--k-syntax-type)" } },
    {
      tags: ["fn(variableName)", "fn(propertyName)"],
      style: { color: "var(--k-syntax-function)" },
    },
    {
      tags: ["propertyName", "definition(variableName)"],
      style: { color: "var(--k-code-text)" },
    },
    {
      tags: ["operator", "punctuation", "bracket"],
      style: { color: "var(--k-syntax-punctuation)" },
    },
    { tags: ["invalid"], style: { color: "var(--k-syntax-invalid)" } },
  ];

const TAGS = tags as unknown as Record<string, Tag | ((t: Tag) => Tag)>;

/** The Lezer tag a `CODE_HIGHLIGHT` name stands for. */
export function tagOf(name: string): Tag {
  const call = /^(fn|special|definition)\((\w+)\)$/.exec(name);
  if (call) {
    const inner = tagOf(call[2] as string);
    const wrap =
      call[1] === "fn" ? tags.function : call[1] === "special" ? tags.special : tags.definition;
    return wrap(inner);
  }
  const tag = TAGS[name];
  if (!tag || typeof tag === "function") throw new Error(`no Lezer tag "${name}"`);
  return tag;
}

/**
 * The theme and highlight extensions every code view uses. `dark` follows the page's
 * `color-scheme` (tokens.css sets it with the base colours), so CodeMirror's own base styles
 * match a later light theme (#42) without a second map.
 */
export function codeTheme(dark: boolean) {
  return [
    EditorView.theme(CODE_THEME, { dark }),
    syntaxHighlighting(
      HighlightStyle.define(CODE_HIGHLIGHT.map((h) => ({ tag: h.tags.map(tagOf), ...h.style }))),
    ),
  ] as const;
}
