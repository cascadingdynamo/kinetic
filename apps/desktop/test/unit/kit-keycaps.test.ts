/**
 * The kit's key caps and Menu row (#132, the palette's rows). Each test is named after the owner's
 * pick it pins (spec "Menu row", 2026-12-04). Geometry (flush right, equal slots, the fade, the
 * value that drops out) is measured in the real window by app-kit-snapshots.test.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { userText as u } from "../../src/shared/strings/index.js";
import { KeyCaps } from "../../src/ui/look/kit/KeyCaps.js";
import { MenuRow, type MenuRowProps, menuRowTip } from "../../src/ui/look/kit/MenuRow.js";

/** A node of the server-rendered markup: enough of a DOM to read children and attributes. */
interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
  text: string;
}

/** Parses React's static markup (balanced tags, self-closed SVG shapes) into a tree. */
function parse(html: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const tag = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(tag)) {
    const top = stack[stack.length - 1] as Node;
    if (m[5] !== undefined) {
      for (const n of stack) n.text += m[5];
      continue;
    }
    if (m[1]) {
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? "").matchAll(/([\w:-]+)(?:="([^"]*)")?/g))
      attrs[a[1] as string] = a[2] ?? "";
    const node: Node = { tag: m[2] as string, attrs, children: [], text: "" };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}

const classes = (n: Node) => (n.attrs.class ?? "").split(" ").filter(Boolean);
const has = (n: Node, cls: string) => classes(n).includes(cls);
function find(n: Node, cls: string): Node | undefined {
  if (has(n, cls)) return n;
  for (const c of n.children) {
    const f = find(c, cls);
    if (f) return f;
  }
  return undefined;
}
function must(n: Node, cls: string): Node {
  const f = find(n, cls);
  if (!f) throw new Error(`no .${cls}`);
  return f;
}

const caps = (shortcut?: string) =>
  must(
    parse(renderToStaticMarkup(h(KeyCaps, shortcut === undefined ? {} : { shortcut }))),
    "k-keycaps",
  );
/** The four slots, in order, each the text of its cap or "" when empty. */
const slots = (shortcut?: string) =>
  caps(shortcut).children.map((s) => ({
    slot: s.attrs["data-slot"],
    cap: s.children.length ? s.text : null,
  }));

const row = (props: Partial<MenuRowProps> = {}) =>
  must(
    parse(
      renderToStaticMarkup(
        h(MenuRow, {
          id: "row-1",
          title: u("Interface Size"),
          gutter: null,
          active: false,
          description: u("Opens Settings at Appearance"),
          onPick: () => {},
          onHover: () => {},
          ...props,
        }),
      ),
    ),
    "k-menu-row",
  );

describe("KeyCaps", () => {
  it("On the right: shortcut key caps, flush right, with fixed Ctrl/Alt/Shift/key slots and never truncated.", () => {
    expect(slots("Shift+L")).toEqual([
      { slot: "ctrl", cap: null },
      { slot: "alt", cap: null },
      { slot: "shift", cap: "Shift" },
      { slot: "key", cap: "L" },
    ]);
    expect(slots("Ctrl+Alt+Shift+R")).toEqual([
      { slot: "ctrl", cap: "Ctrl" },
      { slot: "alt", cap: "Alt" },
      { slot: "shift", cap: "Shift" },
      { slot: "key", cap: "R" },
    ]);
    // any spelling lands in the same slots (canonicalShortcut), the key named as menus name it
    expect(slots("shift+ctrl+PageUp").map((s) => s.cap)).toEqual([
      "Ctrl",
      null,
      "Shift",
      "Page Up",
    ]);
    expect(slots("Shift+ArrowLeft").map((s) => s.cap)).toEqual([null, null, "Shift", "←"]);
    // the plus key itself is a key, not a separator
    expect(slots("Ctrl++").map((s) => s.cap)).toEqual(["Ctrl", null, null, "+"]);
    // the caps are a picture of the shortcut: the row says it as aria-keyshortcuts
    expect(caps("Shift+L").attrs["aria-hidden"]).toBe("true");
    // each cap is the kit's Kbd, as a cap
    const cap = must(caps("Shift+L"), "k-kbd");
    expect(cap.tag).toBe("kbd");
    expect(classes(cap)).toContain("k-kbd--cap");
  });

  it("The fixed modifier slots leave gaps, macOS style.", () => {
    expect(slots("F11")).toEqual([
      { slot: "ctrl", cap: null },
      { slot: "alt", cap: null },
      { slot: "shift", cap: null },
      { slot: "key", cap: "F11" },
    ]);
    // no shortcut: the four slots are still there, empty, so the title's room is the same
    expect(slots().map((s) => s.cap)).toEqual([null, null, null, null]);
  });
});

describe("MenuRow", () => {
  it("Left gutter: a check for on/off and one-of commands, or the kind icon.", () => {
    const on = row({ gutter: "check", checked: true });
    expect(on.attrs["aria-checked"]).toBe("true");
    const onGutter = must(on, "k-menu-row-gutter");
    expect(classes(onGutter)).toContain("k-menu-row-gutter--check");
    expect(onGutter.children.map((c) => c.tag)).toEqual(["svg"]);

    // off draws nothing, and keeps its gutter and aria-checked="false"
    const off = row({ gutter: "check", checked: false });
    expect(off.attrs["aria-checked"]).toBe("false");
    expect(must(off, "k-menu-row-gutter").children).toEqual([]);

    // a kind icon is not a state: no aria-checked
    const setting = row({ gutter: "setting" });
    expect(setting.attrs["aria-checked"]).toBeUndefined();
    const icon = must(setting, "k-menu-row-gutter");
    expect(classes(icon)).not.toContain("k-menu-row-gutter--check");
    expect(icon.children.map((c) => c.tag)).toEqual(["svg"]);
    // each kind draws its own icon
    const drawn = (g: MenuRowProps["gutter"]) =>
      JSON.stringify(must(row({ gutter: g }), "k-menu-row-gutter").children);
    const kinds = (["setting", "panel", "layout", "folder"] as const).map(drawn);
    expect(new Set(kinds).size).toBe(4);

    // nothing: the gutter is still there, empty, so every title starts at the same x
    const none = row({ gutter: null });
    expect(none.attrs["aria-checked"]).toBeUndefined();
    expect(must(none, "k-menu-row-gutter").children).toEqual([]);
  });

  it("After the title, small and dim: the opens-elsewhere arrow, then the setting's current value.", () => {
    const r = row({ gutter: "setting", opens: true, value: "110%", source: "Check Count" });
    const block = must(r, "k-menu-row-title");
    expect(block.children.map((c) => classes(c)[0])).toEqual([
      "k-menu-row-name",
      "k-menu-row-opens",
      "k-menu-row-value",
      "k-menu-row-source",
    ]);
    expect(must(block, "k-menu-row-name").text).toBe("Interface Size");
    expect(must(block, "k-menu-row-value").text).toBe("110%");
    expect(must(block, "k-menu-row-source").text).toBe("Check Count");
    expect(must(block, "k-menu-row-opens").children.map((c) => c.tag)).toEqual(["svg"]);
    // the marks are pictures: the row's description says what Enter does
    expect(must(block, "k-menu-row-opens").attrs["aria-hidden"]).toBe("true");

    // without them, only the title
    expect(must(row(), "k-menu-row-title").children.map((c) => classes(c)[0])).toEqual([
      "k-menu-row-name",
    ]);
  });

  it("No middle column.", () => {
    const r = row({ gutter: "check", checked: true, value: "On", shortcut: "Shift+L" });
    expect(r.children.map((c) => classes(c)[0])).toEqual([
      "k-menu-row-gutter",
      "k-menu-row-title",
      "k-keycaps",
    ]);
    // the keys are there with no shortcut too, so the title's right edge is the same on every row
    expect(row().children.map((c) => classes(c)[0])).toEqual([
      "k-menu-row-gutter",
      "k-menu-row-title",
      "k-keycaps",
    ]);
  });

  it("is an option: selected, disabled when dimmed, described by what Enter does, with its keys", () => {
    const r = row({ active: true, shortcut: "Ctrl+Shift+Z", dimmed: true });
    expect(r.attrs.role).toBe("option");
    expect(r.attrs.id).toBe("row-1");
    expect(r.attrs["aria-selected"]).toBe("true");
    expect(r.attrs["aria-disabled"]).toBe("true");
    expect(r.attrs["aria-description"]).toBe("Opens Settings at Appearance");
    expect(r.attrs["aria-keyshortcuts"]).toBe("Control+Shift+Z");
    expect(classes(r)).toEqual(
      expect.arrayContaining(["k-menu-row", "k-menu-row--active", "k-menu-row--dimmed"]),
    );
    const plain = row();
    expect(plain.attrs["aria-selected"]).toBe("false");
    expect(plain.attrs["aria-disabled"]).toBeUndefined();
    expect(plain.attrs["aria-keyshortcuts"]).toBeUndefined();
  });

  it("a row with a tip is described by both: what Enter does, then the tip", () => {
    const html = renderToStaticMarkup(
      h(MenuRow, {
        id: "r",
        title: u("Refresh Checks"),
        gutter: null,
        active: false,
        description: u("Runs the checks again"),
        tip: u("Added by Check Count"),
        onPick: () => {},
        onHover: () => {},
      }),
    );
    const tree = parse(html);
    const r = must(tree, "k-menu-row");
    // aria-describedby wins over aria-description, so it names both
    const ids = (r.attrs["aria-describedby"] ?? "").split(" ");
    expect(ids).toHaveLength(2);
    const said = (id: string) => {
      const all: Node[] = [];
      const walk = (n: Node) => {
        if (n.attrs.id === id) all.push(n);
        n.children.forEach(walk);
      };
      walk(tree);
      return all.map((n) => [n.text, n.attrs["aria-hidden"]]);
    };
    expect(ids.map(said)).toEqual([
      [["Runs the checks again", "true"]],
      [["Added by Check Count", "true"]],
    ]);
    // the hidden copies are not part of the option's name (they sit outside it)
    expect(r.text).not.toContain("Added by");
    // without a tip, aria-description alone
    expect(row().attrs["aria-describedby"]).toBeUndefined();
  });

  it("a cut title's whole words come first in the tip, then the tip's own words", () => {
    expect(menuRowTip("Safe Zones: Agency kit", "View", true)).toBe("Safe Zones: Agency kit\nView");
    expect(menuRowTip("Safe Zones: Agency kit", undefined, true)).toBe("Safe Zones: Agency kit");
    expect(menuRowTip("Loop Playback", "Playback", false)).toBe("Playback");
    expect(menuRowTip("Loop Playback", undefined, false)).toBe("");
  });

  it("Nothing in the palette ever shows a restart badge or restart wording.", () => {
    const html = renderToStaticMarkup(
      h(MenuRow, {
        id: "r",
        title: u("Interface Size"),
        gutter: "setting",
        opens: true,
        value: "110%",
        active: true,
        description: u("Opens Settings at Appearance"),
        onPick: () => {},
        onHover: () => {},
      }),
    );
    expect(html.toLowerCase()).not.toContain("restart");
    // a title cut short fades: the row never writes an ellipsis of its own
    expect(html).not.toContain("…");
  });
});
