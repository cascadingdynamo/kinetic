/**
 * Pointing at a control and pressing it always shows. The kit showcase holds every kit primitive
 * (look-css-entry.test.ts), so this renders it, finds everything that can be pressed, puts each in
 * its states (off, on, disabled, each with and without the keyboard's focus) and asks the real
 * stylesheet what changes under the pointer. A
 * new control without feedback fails here, and so does a rule for "on" that wins over the one for
 * hover (the Preview's Loop button, once). It also fails a colour that changes at once beside one
 * that fades: the two read as a flicker.
 *
 * The cascade is worked out here (look-cascade.ts), with no window; app-look.test.ts points a
 * real pointer at the Preview's own buttons.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  all,
  classesOf,
  declared,
  type El,
  lineage,
  type Pointing,
  parseMarkup,
  type Rule,
  rulesOf,
} from "./look-cascade.js";
import { apart, colourOf, contrast, over, type Rgb, type Tokens, tokensOf } from "./look-colour.js";
import { UI_DIR } from "./look-scan.js";

// the server renderer draws no portals: what one holds is drawn in place
vi.mock("react-dom", async (load) => ({
  ...(await load<object>()),
  createPortal: (children: unknown) => children,
}));

const read = (file: string) => readFileSync(join(UI_DIR, "look", file), "utf8");
const TOKENS = tokensOf(read("tokens.css"));
const base = (name: string) => colourOf(`var(${name})`, (n) => TOKENS.get(n))?.slice(0, 3) as Rgb;
const PANEL = base("--k-panel");
const KIT = rulesOf(read("kit.css"));

vi.stubGlobal("document", { body: null });
vi.stubGlobal("window", globalThis);
const { KitShowcase, KitStatus } = await import("../../src/ui/look/KitShowcase.js");
const markup =
  renderToStaticMarkup(h(KitShowcase, { toast: () => {} })) + renderToStaticMarkup(h(KitStatus));
afterAll(() => vi.unstubAllGlobals());

/** The least change the eye finds, as a distance in OKLab (`--k-hover` on the panel is 0.044). */
const SEEN = 0.015;

const role = (el: El) => el.attrs.get("role") ?? "";
const isBox = (el: El) =>
  el.tag === "input" && /^(checkbox|radio)$/.test(el.attrs.get("type") ?? "");
/** The native box a label holds: the label takes the press, the box the focus. */
const boxOf = (el: El) => (el.tag === "label" ? all(el).find(isBox) : undefined);
const off = (el: El): boolean =>
  el.attrs.has("disabled") ||
  el.attrs.get("aria-disabled") === "true" ||
  boxOf(el)?.attrs.get("aria-disabled") === "true";
/** The one chosen of a group: pressing it again does nothing, so it answers nothing, unless its
    owner asked for that press (`onRepeat`). */
const chosen = (el: El) =>
  (role(el) === "radio" &&
    el.attrs.get("aria-checked") === "true" &&
    !classesOf(el).includes("k-seg-item--repeat")) ||
  (role(el) === "tab" && el.attrs.get("aria-selected") === "true");

const PRESSED_ROLES =
  /^(button|link|checkbox|switch|radio|tab|option|treeitem|menuitem(checkbox|radio)?)$/;
/** Everything a press does something to, by its tag or its role, whatever the tag. Typing boxes,
    and what is only dragged (a slider, the scrubber's brackets), show the cursor and the focus
    instead. */
const pressable = (el: El) =>
  ["button", "select", "summary", "a"].includes(el.tag) ||
  (el.tag === "input" && el.attrs.get("type") === "color") ||
  boxOf(el) !== undefined ||
  (isBox(el) && !lineage(el).some((e) => e.tag === "label")) ||
  PRESSED_ROLES.test(role(el));

/** `el` with its on and off values swapped, as it is after a press; null when it has none. */
function flipped(el: El): (() => void) | null {
  const swap = (name: string) => () =>
    el.attrs.set(name, el.attrs.get(name) === "true" ? "false" : "true");
  for (const name of ["aria-pressed", "aria-checked", "aria-selected", "aria-expanded"])
    if (["true", "false"].includes(el.attrs.get(name) ?? "") && role(el) !== "option")
      return swap(name);
  if (!classesOf(el).includes("k-iconbtn")) return null;
  // IconButton `on`: in use, not a toggle
  return () => {
    const c = classesOf(el);
    const on = c.includes("k-iconbtn--on");
    el.attrs.set(
      "class",
      (on ? c.filter((x) => x !== "k-iconbtn--on") : [...c, "k-iconbtn--on"]).join(" "),
    );
  };
}

const nameOf = (el: El) =>
  [
    classesOf(el).join("."),
    ...[...el.attrs]
      .filter(([k]) =>
        /^(aria-(pressed|checked|selected|expanded|disabled)|disabled|data-state)$/.test(k),
      )
      .map(([k, v]) => (v === "" ? k : `${k}=${v}`)),
    ...(boxOf(el)?.attrs.get("aria-disabled") === "true" ? ["disabled"] : []),
  ].join(" ");

const COLOURS = ["background-color", "color", "border-color"] as const;
type Look = Map<El, Map<string, { colour: Rgb; value: string; fades: boolean; own: boolean }>>;

/** What is drawn of a control: the colours of it, what is in it, and what holds it. */
function look(el: El, rules: readonly Rule[], on: Pointing): Look {
  const out: Look = new Map();
  const styles = new Map<El, Map<string, string>>();
  const style = (e: El) => {
    const s = styles.get(e) ?? declared(e, rules, on);
    styles.set(e, s);
    return s;
  };
  const value = (e: El, prop: string) => {
    const v = style(e).get(prop);
    return v === undefined || v === "inherit" || v === "currentColor" ? null : v;
  };
  /** A custom property where `e` is: its own, one it is inside of, or the app's token. */
  const token =
    (e: El): Tokens =>
    (name) => {
      for (const at of lineage(e)) {
        const inline = new RegExp(`${name}:([^;]+)`).exec(at.attrs.get("style") ?? "")?.[1];
        const v = inline ?? style(at).get(name);
        if (v !== undefined) return v;
      }
      return TOKENS.get(name);
    };
  const ground = (e: El | null): Rgb => {
    if (!e) return PANEL;
    const c = colourOf(value(e, "background-color") ?? "transparent", token(e));
    return c ? over(c, ground(e.parent)) : ground(e.parent);
  };
  for (const e of new Set([...all(el), ...lineage(el)])) {
    const props = new Map();
    const faded = style(e).get("transition") ?? "";
    for (const prop of COLOURS) {
      const own = value(e, prop);
      let from: string | null = own;
      let owner = e;
      if (prop === "color") {
        if (!(e.text || e.tag === "svg" || own)) continue;
        for (let at = e.parent; from === null && at; at = at.parent) {
          from = value(at, prop);
          owner = at;
        }
        from ??= "var(--k-text)";
      } else if (own === null) from = "transparent";
      const colour = colourOf(from as string, token(owner));
      if (!colour) throw new Error(`${nameOf(e)}: can't read ${prop}: ${from}`);
      props.set(prop, {
        colour: over(colour, prop === "background-color" ? ground(e.parent) : ground(e)),
        value: from,
        fades: faded.includes(prop),
        own: own !== null,
      });
    }
    out.set(e, props);
  }
  return out;
}

/** The colours that differ between two looks, by how much. */
function changes(a: Look, b: Look) {
  const out: { el: El; prop: string; by: number; fades: boolean; own: boolean }[] = [];
  for (const [el, props] of a)
    for (const [prop, was] of props) {
      const now = b.get(el)?.get(prop);
      if (!now || (was.value === now.value && was.own === now.own)) continue;
      // a colour of its own at one end and its parent's at the other never fades as one
      const steady = was.own === now.own;
      out.push({
        el,
        prop,
        by: apart(was.colour, now.colour),
        fades: steady && (now.fades || !now.own),
        own: was.own || now.own,
      });
    }
  return out;
}
const most = (c: { by: number }[]) => Math.max(0, ...c.map((x) => x.by));

interface Case {
  name: string;
  off: boolean;
  chosen: boolean;
  /** Whether pointing at it shows the arrow, as for what can't be pressed. */
  arrow: boolean;
  /** The keyboard's focus lights it already (a menu's item), so pointing at it adds nothing. */
  lit: boolean;
  rest: Look;
  hover: Look;
  press: Look;
}

/** What a kit class that can be switched off looks like switched off (`disabled`). */
const CAN_BE_DISABLED = ["k-btn", "k-iconbtn", "k-toggle", "k-select", "k-colorfield-pick"];

/** Every different pressable of `root`, off, on and disabled, at rest, pointed at and pressed. */
function cases(root: El, rules: readonly Rule[]): Case[] {
  const seen = new Map<string, Case>();
  const take = (el: El) => {
    const name = nameOf(el);
    if (seen.has(name)) return;
    const at = new Set(lineage(el));
    // a list's row is lit by its list (MenuRow `active`), which follows the pointer
    const lit = role(el) === "option" && !off(el);
    const was = el.attrs.get("class") ?? "";
    const plain = was.replace(" k-menu-row--active", "");
    el.attrs.set("class", plain);
    const rest = look(el, rules, {});
    if (lit) el.attrs.set("class", `${plain} k-menu-row--active`);
    const state = {
      off: off(el),
      chosen: chosen(el),
      arrow: declared(el, rules, { hover: at }).get("cursor") === "default",
    };
    seen.set(name, {
      name,
      ...state,
      lit: false,
      rest,
      hover: look(el, rules, { hover: at }),
      press: look(el, rules, { hover: at, active: at }),
    });
    // the focus stays in a list's search box, never on its rows
    if (role(el) !== "option") {
      const focus = boxOf(el) ?? el;
      // a menu used from the keyboard says so (Menu.tsx)
      const menu = lineage(el).find((e) => classesOf(e).includes("k-menu"));
      const keys = menu?.attrs.has("data-keys");
      menu?.attrs.set("data-keys", "");
      const focused = look(el, rules, { focus });
      seen.set(`${name} focused`, {
        name: `${name} focused`,
        ...state,
        lit: most(changes(rest, focused)) >= SEEN,
        rest: focused,
        hover: look(el, rules, { focus, hover: at }),
        press: look(el, rules, { focus, hover: at, active: at }),
      });
      if (!keys) menu?.attrs.delete("data-keys");
    }
    el.attrs.set("class", was);
  };
  for (const el of all(root).filter(pressable)) {
    const flip = flipped(el);
    for (let i = 0; i < (flip ? 2 : 1); i++) {
      take(el);
      if (!off(el) && classesOf(el).some((c) => CAN_BE_DISABLED.includes(c))) {
        el.attrs.set("disabled", "");
        take(el);
        el.attrs.delete("disabled");
      }
      flip?.();
    }
  }
  return [...seen.values()];
}

/** Answers that aren't a colour, by class: the reason. */
const ANSWERED_ELSEWHERE: Record<string, string> = {
  "k-tlclip-body": "the press selects the clip or starts its drag: the ring is the answer",
  // the list's highlight is drawn, and hidden while it has nothing to list
  "k-morebtn--empty": "hidden",
};
const answered = (c: Case) =>
  Object.keys(ANSWERED_ELSEWHERE).some((k) => c.name.split(/[ .]/).includes(k));

/** The pressables pointing at which, or pressing which, shows nothing. */
function silent(list: readonly Case[]): string[] {
  return list
    .filter((c) => !c.off && !c.chosen)
    .flatMap((c) => [
      ...(!c.lit && most(changes(c.rest, c.hover)) < SEEN ? [`${c.name}: pointing`] : []),
      ...(most(changes(c.hover, c.press)) < SEEN && !answered(c) ? [`${c.name}: pressing`] : []),
    ]);
}

/** Colours that change at once while another of the same control fades. */
function jumps(list: readonly Case[]): string[] {
  const found = new Set<string>();
  for (const c of list)
    for (const [a, b, when] of [
      [c.rest, c.hover, "pointing"],
      [c.hover, c.press, "pressing"],
    ] as const) {
      const moved = changes(a, b).filter((x) => x.by > 0.001);
      if (!moved.some((x) => x.fades && x.own)) continue;
      for (const x of moved)
        if (!x.fades) found.add(`${c.name}: ${when}: ${x.prop} of ${classesOf(x.el).join(".")}`);
    }
  return [...found];
}

const CASES = cases(parseMarkup(markup), KIT);

describe("pointing and pressing show", () => {
  it("finds the kit's controls, off and on", () => {
    const names = CASES.map((c) => c.name);
    for (const some of [
      "k-iconbtn aria-pressed=true",
      "k-iconbtn aria-pressed=false",
      "k-iconbtn.k-iconbtn--caption.k-iconbtn--on",
      "k-toggle aria-checked=true",
      "k-fold-btn aria-expanded=true",
      "k-seg-item aria-checked=false",
      "k-seg-item aria-checked=true",
      "k-seg-item.k-seg-item--repeat aria-checked=true",
      "k-colorfield-pick",
      "k-checkbox",
      "k-checkbox disabled",
      "k-menu-item focused",
    ])
      expect(names).toContain(some);
  });

  it("on every control that can be pressed, off and on", () => {
    expect(silent(CASES)).toEqual([]);
  });

  it("on nothing that is disabled or already chosen, which keeps the arrow", () => {
    const quiet = CASES.filter((c) => c.off || c.chosen);
    expect(quiet.length).toBeGreaterThan(5);
    expect(
      quiet
        .filter((c) => most(changes(c.rest, c.hover)) > 0 || most(changes(c.rest, c.press)) > 0)
        .map((c) => c.name),
    ).toEqual([]);
    expect(quiet.filter((c) => c.chosen && !c.arrow).map((c) => c.name)).toEqual([]);
  });

  it("with no colour that jumps beside one that fades", () => {
    expect(jumps(CASES)).toEqual([]);
  });

  it("with its words still readable (4.5:1, WCAG 1.4.3)", () => {
    const low: string[] = [];
    for (const c of CASES.filter((x) => !x.off))
      for (const [when, seen] of [
        ["pointing", c.hover],
        ["pressing", c.press],
      ] as const)
        for (const [el, props] of seen) {
          const ink = props.get("color");
          const under = props.get("background-color");
          if (!el.text || !ink || !under || el.tag === "#root") continue;
          const ratio = contrast(ink.colour, under.colour);
          if (ratio < 4.5)
            low.push(`${c.name}: ${when}: ${classesOf(el).join(".")} ${ratio.toFixed(2)}`);
        }
    expect(low).toEqual([]);
  });
});

describe("the check finds what it is for", () => {
  const of = (css: string, html = '<button class="a" aria-pressed="false">x</button>') =>
    cases(parseMarkup(html), rulesOf(css));
  const HOVER =
    ".a:hover { background: var(--k-press); } .a:active { background: var(--k-panel-2); }";

  it("a control with no feedback, and one whose on state wins over it", () => {
    // off and on, with and without the focus, pointing and pressing
    expect(silent(of(".a { color: var(--k-dim); }"))).toHaveLength(8);
    expect(silent(of(HOVER))).toEqual([]);
    expect(
      silent(of(`${HOVER} .a[aria-pressed="true"] { background: var(--k-accent-fill); }`)),
    ).toEqual(
      ["a aria-pressed=true", "a aria-pressed=true focused"].flatMap((n) => [
        `${n}: pointing`,
        `${n}: pressing`,
      ]),
    );
  });

  it("whatever its tag: a div that acts as a button, a box in its label", () => {
    for (const html of [
      '<div role="button" class="a">x</div>',
      '<div role="menuitem" class="a">x</div>',
      '<label class="a"><input type="checkbox"/>x</label>',
    ]) {
      expect(silent(of(".a { color: var(--k-dim); }", html))).toHaveLength(4);
      expect(silent(of(HOVER, html))).toEqual([]);
    }
  });

  it("a focus rule that wins over the one for a press", () => {
    const html = '<button class="a">x</button>';
    expect(
      silent(of(`${HOVER} button.a:focus { background: var(--k-accent-fill); }`, html)),
    ).toEqual(["a focused: pressing"]);
  });

  it("a part that changes at once beside one that fades, and one that only stops inheriting", () => {
    const html = '<button class="a"><span class="b">x</span></button>';
    const fade =
      ".a { color: var(--k-dim); transition: color var(--k-dur-fast) var(--k-ease); } .a:hover { color: var(--k-text); }";
    expect(jumps(of(fade, html))).toEqual([]);
    expect(jumps(of(`${fade} .a:not(:hover) .b { color: var(--k-faint); }`, html))).toEqual([
      "a: pointing: color of b",
      "a focused: pointing: color of b",
    ]);
    expect(
      jumps(
        of(`${fade} .b { color: var(--k-faint); } .a:hover .b { color: var(--k-text); }`, html),
      ),
    ).toEqual(["a: pointing: color of b", "a focused: pointing: color of b"]);
  });

  it("the cascade: specificity, order, :not, :has and :where", () => {
    const [el] = parseMarkup('<p class="x"><i class="y"></i></p>').children as [El];
    const colour = (css: string) => declared(el, rulesOf(css), {}).get("color");
    expect(colour("p.x { color: a; } .x { color: b; }")).toBe("a");
    expect(colour(".x { color: a; } .x { color: b; }")).toBe("b");
    expect(colour(".x:not(.z, #w) { color: a; } p.x { color: b; }")).toBe("a");
    expect(colour(".x:has(> .y) { color: a; } .x { color: b; }")).toBe("a");
    expect(colour(":where(.x) { color: a; } p { color: b; }")).toBe("b");
    expect(colour("@media (x) { .x { color: a; } } p { color: b; }")).toBe("b");
    expect(() => rulesOf(".x:nth-child(2) { color: a; }")).toThrow("nth-child");
  });
});
