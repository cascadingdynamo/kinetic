/* biome-ignore-all lint/correctness/noChildrenProp: createElement needs `children` as a prop for components that require it */
/** Kit controls with behaviour worth pinning: the TextField combobox mode and the "row" IconButton. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { setLocale, userText as u } from "../../src/shared/strings/index.js";
import { CardPicker, focusFellOut, heldAfterBlur } from "../../src/ui/look/kit/CardPicker.js";
import { Checkbox, type CheckboxProps } from "../../src/ui/look/kit/Checkbox.js";
import { ColorField } from "../../src/ui/look/kit/ColorField.js";
import { CARD_COLUMNS } from "../../src/ui/look/kit/card-grid-math.js";
import { DialogFoot } from "../../src/ui/look/kit/DialogFoot.js";
import { FoldHeader } from "../../src/ui/look/kit/FoldHeader.js";
import { noteFocus } from "../../src/ui/look/kit/focus-modality.js";
import { HeaderRow } from "../../src/ui/look/kit/HeaderRow.js";
import { IconButton } from "../../src/ui/look/kit/IconButton.js";
import { InlineNumber, readEntry } from "../../src/ui/look/kit/InlineNumber.js";
import { Kbd } from "../../src/ui/look/kit/Kbd.js";
import { Menu, type MenuEntry } from "../../src/ui/look/kit/Menu.js";
import { MoreButton } from "../../src/ui/look/kit/MoreButton.js";
import { MIXED_MARK } from "../../src/ui/look/kit/mixed.js";
import { reservedChars } from "../../src/ui/look/kit/number-scrub.js";
import { RowButton } from "../../src/ui/look/kit/RowButton.js";
import { SearchField } from "../../src/ui/look/kit/SearchField.js";
import { SectionList, type SectionListProps } from "../../src/ui/look/kit/SectionList.js";
import { SectionSwitch } from "../../src/ui/look/kit/SectionSwitch.js";
import {
  SegmentedControl,
  SegmentSelect,
  segmentArrow,
  segmentKey,
  segmentsFit,
} from "../../src/ui/look/kit/SegmentedControl.js";
import { Select } from "../../src/ui/look/kit/Select.js";
import { Slider } from "../../src/ui/look/kit/Slider.js";
import { TextField } from "../../src/ui/look/kit/TextField.js";
import { Toggle } from "../../src/ui/look/kit/Toggle.js";
import {
  accessibleName,
  titleRepeatsName,
  tooltipDescription,
} from "../../src/ui/look/kit/Tooltip.js";

const field = (combobox?: { controls: string; expanded: boolean; activeDescendant?: string }) =>
  renderToStaticMarkup(
    h(TextField, {
      label: u("Search"),
      value: "",
      onChange: () => {},
      ...(combobox ? { combobox } : {}),
    }),
  );

/** Gives the list a key: there is no DOM. */
function ListProbe({ list, e }: { list: SectionListProps<string>; e: object }) {
  SectionList(list).props.onKeyDown(e);
  return null;
}

describe("SectionList", () => {
  it.each([
    ["b", ["-1", "0"]],
    ["", ["0", "-1"]],
  ])("has one Tab stop, also with none chosen (%j)", (value, stops) => {
    const items = ["a", "b"].map((v) => ({ value: v, title: u(v) }));
    const html = renderToStaticMarkup(
      h(SectionList, { label: u("Drafts"), items, value, onChange: () => {} }),
    );
    expect([...html.matchAll(/tabindex="(-?\d)"/g)].map((m) => m[1])).toEqual(stops);
  });

  it.each(["ArrowDown", "ArrowUp", "Home", "End"])(
    "asked to, leaves %s to the app after a mouse click, never after Tab",
    (key) => {
      const items = ["a", "b", "c"].map((v) => ({ value: v, title: u(v) }));
      const onChange = vi.fn();
      /** Whether the list took the key. */
      const took = (how: "keyboard" | "pointer", more: object) => {
        const target = { dataset: { value: "b" } };
        const preventDefault = vi.fn();
        noteFocus(target, how);
        const list = { label: u("Drafts"), items, value: "b", onChange, ...more };
        renderToStaticMarkup(h(ListProbe, { list, e: { key, target, preventDefault } }));
        return preventDefault.mock.calls.length > 0;
      };
      expect(took("pointer", { keyboardFocusOnly: true })).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
      expect(took("keyboard", { keyboardFocusOnly: true })).toBe(true);
      expect(took("pointer", {})).toBe(true);
      expect(onChange).toHaveBeenCalledTimes(2);
    },
  );
});

describe("TextField combobox", () => {
  it("is a plain text field without the prop", () => {
    const html = field();
    expect(html).not.toContain("role=");
    expect(html).not.toContain("aria-expanded");
    expect(html).not.toContain("aria-controls");
  });

  it("names the list it drives, and the highlighted result", () => {
    const html = field({ controls: "list-1", expanded: true, activeDescendant: "list-1-2" });
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-controls="list-1"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-activedescendant="list-1-2"');
  });

  it("says collapsed, with no highlighted result, when the list is empty", () => {
    const html = field({ controls: "list-1", expanded: false });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("aria-activedescendant");
  });
});

/** A Checkbox whose elements `pressIn` gets. */
function Pressed({ pressIn, ...props }: CheckboxProps & { pressIn: (el: unknown) => void }) {
  const el = Checkbox(props);
  pressIn(el);
  return el;
}

describe("Checkbox", () => {
  const html = (props: object) =>
    renderToStaticMarkup(
      h(Checkbox, { label: u("Move Clip"), checked: true, onChange: () => {}, ...props }),
    );

  it("off, says so and keeps the keyboard, so its reason can be read there", () => {
    const off = html({ disabled: true, title: u("Move Clip can't go in: the timing changed") });
    expect(off).toContain('aria-disabled="true"');
    expect(off).not.toMatch(/ disabled(=|\s|>)/);
    // the reason is a description, not the browser's own tip, which no keyboard shows
    expect(off).not.toContain(" title=");
    expect(html({})).not.toContain("aria-disabled");
  });

  it("off, takes no press", () => {
    type El = { type?: unknown; props?: { children?: unknown; onChange?: (e: object) => void } };
    /** Presses each input in `n`, as React would. */
    const pressIn = (n: unknown): void => {
      if (Array.isArray(n)) {
        for (const each of n) pressIn(each);
        return;
      }
      const { type, props } = (n ?? {}) as El;
      if (type === "input") props?.onChange?.({ currentTarget: { checked: false } });
      if (props?.children) pressIn(props.children);
    };
    const press = (disabled: boolean) => {
      const onChange = vi.fn();
      // rendered through a component of our own, whose elements can be read
      renderToStaticMarkup(
        h(Pressed, { label: u("Move Clip"), checked: true, onChange, disabled, pressIn }),
      );
      return onChange.mock.calls;
    };
    expect(press(false)).toEqual([[false]]);
    expect(press(true)).toEqual([]);
  });

  it("is named by its label's words, so its tip adds only the reason", () => {
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4 });
    try {
      const words = [{ textContent: "Move Clip" }];
      const createTreeWalker = (root: { words: typeof words }) => {
        const nodes = [...root.words];
        return { nextNode: () => nodes.shift() ?? null };
      };
      const ownerDocument = { createTreeWalker };
      const label = { words, ownerDocument };
      const input = {
        words: [],
        ownerDocument,
        ariaLabelledByElements: null,
        getAttribute: () => null,
        closest: (s: string) => (s === "label" ? label : null),
      };
      const name = accessibleName(input as never);
      expect(tooltipDescription(name, "Move Clip can't go in: it is locked")).toBe(
        "can't go in: it is locked",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("with or without a tip it is one element tree, so turning it on or off keeps the focus", () => {
    const shape = (s: string) =>
      s.replace(/<span id=.*?<\/span>/, "").replace(/ aria-disabled="true"/, "");
    expect(shape(html({ title: u("Already in the project"), disabled: true }))).toBe(
      shape(html({})),
    );
  });

  it("shrink cuts a long label in its row", () => {
    expect(html({ shrink: true })).toContain("k-checkbox--shrink");
    expect(html({ shrink: true })).toContain("k-tip-anchor--shrink");
  });
});

describe("IconButton size", () => {
  const cls = (size?: "sm" | "md" | "lg" | "row") =>
    /class="(k-iconbtn[^"]*)"/.exec(
      renderToStaticMarkup(h(IconButton, { icon: "x", label: u("L"), ...(size ? { size } : {}) })),
    )?.[1];
  it("row is its own class, sm and md are unchanged", () => {
    expect(cls("row")).toBe("k-iconbtn k-iconbtn--row");
    expect(cls("sm")).toBe("k-iconbtn k-iconbtn--sm");
    expect(cls()).toBe("k-iconbtn");
  });
});

describe("RowButton treeItem", () => {
  const row = (treeItem?: {
    level: number;
    setSize: number;
    posInSet: number;
    expanded?: boolean;
    owns?: string;
  }) =>
    renderToStaticMarkup(
      h(RowButton, { onClick: () => {}, children: "x", ...(treeItem ? { treeItem } : {}) }),
    );
  it("a tree's row says its level and place, and whether its rows show only when it has some", () => {
    const step = row({ level: 2, setSize: 3, posInSet: 1 });
    expect(step).toContain('role="treeitem"');
    expect(step).toContain('aria-level="2"');
    expect(step).toContain('aria-setsize="3"');
    expect(step).toContain('aria-posinset="1"');
    expect(step).not.toContain("aria-expanded");
    expect(row({ level: 1, setSize: 2, posInSet: 1, expanded: false })).toContain(
      'aria-expanded="false"',
    );
  });
  it("an open row owns its rows' group, so a screen reader ties the steps to it", () => {
    expect(row({ level: 1, setSize: 1, posInSet: 1, expanded: true, owns: "g1" })).toContain(
      'aria-owns="g1"',
    );
  });
  it("any other row is a plain button that says nothing of a tree", () => {
    expect(row()).not.toMatch(/role=|aria-level|aria-expanded/);
  });
  it("a disabled tree row is still a button the keyboard can be on", () => {
    const html = renderToStaticMarkup(
      h(RowButton, {
        onClick: () => {},
        children: "x",
        disabled: true,
        tabIndex: 0,
        treeItem: { level: 1, setSize: 2, posInSet: 2 },
      }),
    );
    expect(html).toMatch(/^<button [^>]*tabindex="0" aria-disabled="true" role="treeitem"/);
    expect(html).not.toContain(" disabled");
  });
});

describe("IconButton text", () => {
  const html = renderToStaticMarkup(h(IconButton, { text: u("100%"), label: u("Zoom") }));
  it("shows the text and puts it in the accessible name (WCAG 2.5.3 Label in Name)", () => {
    expect(html).toContain('aria-label="Zoom: 100%"');
    expect(html).toMatch(/>100%<\/button>/);
    expect(/class="(k-iconbtn[^"]*)"/.exec(html)?.[1]).toBe("k-iconbtn k-iconbtn--text");
  });
});

describe("Slider name", () => {
  const slider = (name?: string) =>
    renderToStaticMarkup(
      h(Slider, {
        label: u("Size"),
        min: 1,
        max: 3,
        step: 1,
        value: 2,
        valueText: (v: number) => u(`${v}`),
        onChange: () => {},
        onCommit: () => {},
        ...(name ? { name: u(name) } : {}),
      }),
    );
  it("a longer accessible name keeps the visible label in it (WCAG 2.5.3)", () => {
    expect(slider("Interface size")).toContain('aria-label="Interface size"');
    expect(slider()).not.toContain("aria-label");
  });
});

describe("IconButton with a value, in a language that words the name its own way", () => {
  it("never describes the control by its tooltip (the value already makes the tip a repeat)", () => {
    setLocale("xx", { "kit.iconButton.named": "{value} ({label})" });
    try {
      const html = renderToStaticMarkup(h(IconButton, { text: u("100%"), label: u("Zoom") }));
      expect(html).toContain('aria-label="100% (Zoom)"');
      expect(html).not.toContain("k-visually-hidden");
    } finally {
      setLocale("en", null);
    }
  });
});

describe("InlineNumber at rest", () => {
  const html = renderToStaticMarkup(
    h(InlineNumber, {
      value: 124,
      min: 0,
      max: 1439,
      onCommit: () => {},
      valueLabel: u("Frame 124"),
      label: u("Go to Frame"),
      hint: u("Double-click to edit"),
      shortcut: "G",
      error: { what: u("Not a frame."), fix: u("Type 0–1439.") },
    }),
  );
  it("shows only the number: no field until it is opened", () => {
    expect(html).not.toContain("<input");
    expect(html).toMatch(/>124<\/button>/);
    expect(html).not.toContain("Not a frame");
  });
  it("is a named button in the Tab order (Enter, Space or a click from a screen reader opens it)", () => {
    expect(html).toContain('<button type="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="Frame 124"');
  });
  it("reserves room for the widest value, so its neighbours never move", () => {
    expect(html).toContain("--k-inline-num-ch:4");
    expect(reservedChars(0, 1439, 7)).toBe(4);
    expect(reservedChars(0, 99, 7)).toBe(2);
    expect(reservedChars(-100, 99, 7)).toBe(4);
    expect(reservedChars(-Infinity, Infinity, 12345)).toBe(5);
    expect(reservedChars(0, 0, 0)).toBe(1);
  });
  it("with a format, reserves room for the longer of the formatted ends", () => {
    const pad = (n: number) => String(n).padStart(4, "0");
    expect(reservedChars(0, 500, 42, 0, undefined, pad)).toBe(4);
    expect(reservedChars(0, 99999, 42, 0, undefined, pad)).toBe(5);
    expect(reservedChars(-Infinity, Infinity, 7, 0, undefined, pad)).toBe(4);
    const shown = renderToStaticMarkup(
      h(InlineNumber, {
        value: 42,
        min: 0,
        max: 500,
        format: pad,
        onCommit: () => {},
        valueLabel: u("Count 0042"),
        label: u("Set Count"),
        hint: u("Double-click to edit"),
        error: { what: u("Not a count."), fix: u("Type 0–500.") },
      }),
    );
    expect(shown).toContain("--k-inline-num-ch:4");
    expect(shown).toMatch(/>0042<\/button>/);
  });
  it("clamps what a custom parse reads, as it clamps a plain number", () => {
    const loose = (t: string) => (t === "?" ? undefined : Number(t));
    expect(readEntry("500", 0, 100, loose)).toBe(100);
    expect(readEntry("-5", 0, 100, loose)).toBe(0);
    expect(readEntry("42", 0, 100, loose)).toBe(42);
    expect(readEntry("?", 0, 100, loose)).toBeUndefined();
    expect(readEntry("500", 0, 100)).toBe(100);
  });
});

describe("IconButton caption (an icon and a name at one width)", () => {
  const html = renderToStaticMarkup(
    h(IconButton, { icon: "i", caption: u("Reels"), label: u("Safe Zones"), on: true }),
  );
  it("names the button 'label: caption', and draws the caption after the icon", () => {
    expect(html).toContain('aria-label="Safe Zones: Reels"');
    expect(html).toContain('class="k-iconbtn k-iconbtn--caption k-iconbtn--on"');
    expect(html).toMatch(/i<span class="k-iconbtn-caption">Reels<\/span><\/button>/);
  });
});

describe("a tooltip that only repeats the accessible name describes nothing", () => {
  it("the same words, or the start of a 'label: value' name, repeat it", () => {
    expect(titleRepeatsName("Play", "Play")).toBe(true);
    expect(titleRepeatsName("Play", " Play ")).toBe(true);
    // a caption or text button: name "Safe Zones: Reels", tooltip "Safe Zones" (or the whole name)
    expect(titleRepeatsName("Safe Zones: Reels", "Safe Zones")).toBe(true);
    expect(titleRepeatsName("Safe Zones: Reels", "Safe Zones: Reels")).toBe(true);
    expect(titleRepeatsName("Zoom: Fit", "Zoom")).toBe(true);
    expect(titleRepeatsName("Safe   Zones", "Safe Zones")).toBe(true);
  });

  it("keeps new information when the tip leads with the control's name", () => {
    expect(tooltipDescription("Shadow", "Shadow on: drawn on the clip")).toBe(
      "on: drawn on the clip",
    );
    expect(tooltipDescription("Play", "Play: starts at the current frame")).toBe(
      "starts at the current frame",
    );
    expect(tooltipDescription("Play", "Playback starts here")).toBe("Playback starts here");
    expect(tooltipDescription("Play", "Play")).toBe("");
    expect(tooltipDescription("Zoom: Fit", "Zoom")).toBe("");
    expect(tooltipDescription("Frame 3", "Double-click to edit")).toBe("Double-click to edit");
  });

  it("anything that adds words still describes", () => {
    expect(titleRepeatsName("Frame 3", "Double-click to edit")).toBe(false);
    expect(titleRepeatsName("Safe", "Safe Zones")).toBe(false);
    expect(titleRepeatsName("Safe Zones Folder", "Safe Zones")).toBe(false);
    expect(titleRepeatsName("Safe Zones: Reels", "")).toBe(false);
  });
});

describe("Menu choosers", () => {
  const menu = (items: MenuEntry[], width?: "chooser") =>
    renderToStaticMarkup(
      h(Menu, {
        inline: true,
        at: { x: 0, y: 0 },
        label: u("Safe Zones"),
        items,
        onClose: () => {},
        ...(width ? { width } : {}),
      }),
    );
  const plain: MenuEntry[] = [
    { label: u("Zoom to fit"), shortcut: "Shift+Z", onSelect: () => {} },
    { separator: true },
    { label: u("Reset layout"), disabled: true, onSelect: () => {} },
  ];

  it("a menu without choices has no checks, plain menu items", () => {
    const html = menu(plain);
    expect(html).toContain('class="k-menu k-menu--inline"');
    expect(html).not.toContain("k-menu-check");
    expect(html).not.toContain("aria-checked");
    expect(html.match(/role="menuitem"/g)).toHaveLength(2);
  });

  it("keeps the shortcut visible without adding it to the menu item's name", () => {
    const html = menu(plain);
    expect(html).toMatch(/role="menuitem"[^>]*aria-keyshortcuts="Shift\+Z"/);
    expect(html).toMatch(/<kbd[^>]*aria-hidden="true"[^>]*>Shift\+Z<\/kbd>/);
    expect(html.match(/aria-keyshortcuts=/g)).toHaveLength(1);
    // A standalone key in the shortcut list has no control to announce it.
    expect(renderToStaticMarkup(h(Kbd, { children: "Shift+Z" }))).not.toContain("aria-hidden");
  });

  it("choices are radio or checkbox items with aria-checked; only a chosen one draws its check", () => {
    const html = menu([
      { label: u("None"), checked: false, onSelect: () => {} },
      { label: u("Reels"), checked: true, onSelect: () => {} },
      { label: u("Crop Marks"), checked: true, toggle: true, onSelect: () => {} },
      { label: u("Show Safe Zones Folder"), onSelect: () => {} },
    ]);
    // no menu-wide check column: the check lies in the item's leading padding
    expect(html).not.toContain("k-menu--checks");
    expect(html).toMatch(/role="menuitemradio"[^>]*aria-checked="false"/);
    expect(html).toMatch(/role="menuitemradio"[^>]*aria-checked="true"/);
    expect(html).toMatch(/role="menuitemcheckbox"[^>]*aria-checked="true"/);
    // only the chosen ones draw the check (over the padding, so no label moves)
    expect(html.match(/class="k-menu-check"/g)).toHaveLength(2);
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain(">Reels</span>");
  });

  it("a group is labelled by its label; a hint and a badge's words describe the item", () => {
    const html = menu([
      {
        group: u("Viewer"),
        items: [{ label: u("Stories"), checked: true, onSelect: () => {} }],
      },
      {
        label: u("TV 16:9"),
        checked: false,
        disabled: true,
        hint: u("Use with landscape video."),
        badge: { icon: "F", label: u("From tv.json in the safe zones folder") },
        onSelect: () => {},
      },
    ]);
    const group = /<div role="group" aria-labelledby="([^"]+)"/.exec(html);
    expect(group).not.toBeNull();
    expect(html).toContain(
      `id="${group?.[1]}" class="k-menu-group-label" aria-hidden="true">Viewer`,
    );
    expect(html).toContain(
      'aria-description="Use with landscape video. From tv.json in the safe zones folder"',
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('<span class="k-menu-badge" aria-hidden="true">F</span>');
    expect(html).toContain("k-menu--badges");
    // aria-description already says the hint: the tooltip around the item adds no second copy
    expect(html).not.toContain("k-visually-hidden");
    expect(html).not.toMatch(/(id|aria-describedby)="[^"]*-desc"/);
  });

  it('width="chooser" gives the menu its fixed-width class', () => {
    expect(menu(plain, "chooser")).toContain('class="k-menu k-menu--inline k-menu--chooser"');
  });
});

describe("Menu remove action", () => {
  const menu = (items: MenuEntry[]) =>
    renderToStaticMarkup(
      h(Menu, {
        inline: true,
        at: { x: 0, y: 0 },
        label: u("More tabs"),
        items,
        onClose: () => {},
      }),
    );
  const rows: MenuEntry[] = [
    {
      label: u("Inspector"),
      remove: { label: u("Close Inspector"), onSelect: () => {} },
      onSelect: () => {},
    },
    {
      label: u("Output"),
      shortcut: "Shift+←",
      remove: { label: u("Close Output"), onSelect: () => {} },
      onSelect: () => {},
    },
  ];

  it("each row is one menu item named by its label; Delete is its keyboard way to remove", () => {
    const html = menu(rows);
    expect(html).toContain("k-menu--removes");
    expect(html.match(/role="menuitem"/g)).toHaveLength(2);
    expect(html).toMatch(/role="menuitem"[^>]*aria-keyshortcuts="Delete Backspace"/);
    expect(html).toContain('aria-keyshortcuts="Shift+ArrowLeft Delete Backspace"');
    expect(html).toContain(">Shift+←</kbd>");
    // the row's wrapper adds no role of its own
    expect(html.match(/class="k-menu-row" role="none"/g)).toHaveLength(2);
  });

  it("the X is pointer and touch only: no Tab stop, hidden from the accessibility tree, labelled, no tooltip", () => {
    const html = menu(rows);
    const x = /<button[^>]*class="k-menu-remove"[^>]*>/.exec(html)?.[0] ?? "";
    expect(x).toContain('tabindex="-1"');
    expect(x).toContain('aria-hidden="true"');
    expect(x).toContain('aria-label="Close Inspector"');
    expect(x).not.toContain("title=");
    expect(html).not.toContain("k-tip-anchor");
    // the X sits outside the menu item (never a control inside a control)
    expect(html).not.toMatch(/role="menuitem"[^>]*>(?:(?!<\/button>).)*k-menu-remove/);
  });

  it("a menu without remove actions is unchanged", () => {
    const html = menu([{ label: u("Zoom to fit"), onSelect: () => {} }]);
    expect(html).not.toContain("k-menu-row");
    expect(html).not.toContain("k-menu--removes");
    expect(html).not.toContain("aria-keyshortcuts");
  });
});

describe("MoreButton", () => {
  const more = (count: number, expanded = false) =>
    renderToStaticMarkup(
      h(MoreButton, { count, label: u(`${count} more tabs`), expanded, onOpen: () => {} }),
    );

  it("is a menu button named by its words, with the count as a badge in a fixed slot", () => {
    const html = more(2);
    expect(html).toMatch(/<button[^>]*class="k-morebtn"/);
    expect(html).toContain('aria-label="2 more tabs"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("data-badge-slot");
    expect(html).toContain('<span class="k-badge-count">2</span>');
    expect(more(2, true)).toContain('aria-expanded="true"');
  });

  it("with nothing to list, it keeps its place but is hidden (no Tab stop, no name read)", () => {
    const html = more(0);
    expect(html).toContain("k-morebtn--empty");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('tabindex="-1"');
  });

  it("under a compact row it shows the chevron alone, and its name still holds the count", async () => {
    const { MORE_COMPACT } = await import("../../src/ui/look/kit/MoreButton.js");
    expect(MORE_COMPACT).toBe("data-more-compact");
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
    const rule = (sel: string) =>
      new RegExp(`\\[data-more-compact\\] ${sel.replace(/\./g, "\\.")} \\{([^}]*)\\}`).exec(
        css,
      )?.[1] ?? "";
    expect(rule(".k-morebtn .k-badge-count")).toMatch(/display:\s*none/);
    expect(rule(".k-morebtn .k-badge-slot")).toMatch(/width:\s*auto/);
    expect(more(3)).toContain('aria-label="3 more tabs"');
  });

  it("marks a state of what it lists beside its chevron, not as a warning", () => {
    const html = renderToStaticMarkup(
      h(MoreButton, {
        count: 3,
        label: u("3 more, muted"),
        state: h("i", { id: "off" }),
        expanded: false,
        onOpen: () => {},
      }),
    );
    expect(html).toContain(
      '<span class="k-morebtn-state" aria-hidden="true"><i id="off"></i></span>',
    );
    // the button's own face is as it is without a state
    expect(html).toContain("k-badge--dim");
    expect(html).toMatch(/<svg.*<span class="k-badge-count">3<\/span>/);
    expect(more(3)).not.toContain("k-morebtn-state");
  });
});

describe("Menu height", () => {
  it("every menu scrolls inside its room (max-height is set where it is placed)", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
    const rule = /\n\.k-menu \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/overflow-y:\s*auto/);
    const tsx = readFileSync(new URL("../../src/ui/look/kit/Menu.tsx", import.meta.url), "utf8");
    expect(tsx).toMatch(/maxHeight: room/);
  });
});

type Unit = "frames" | "time" | "seconds";
const options = [
  { value: "frames" as const, title: u("Frames") },
  {
    value: "time" as const,
    title: u("Time"),
    disabled: true,
    disabledReason: u("Set a frame rate first."),
  },
  { value: "seconds" as const, title: u("Seconds") },
];

type SegmentsView = {
  props: {
    children: { props: { onChoose: () => void } }[];
    onKeyDown: (e: object) => void;
  };
};

/** Renders the segments with "frames" chosen and hands their handlers to `act`: there is no DOM. */
function SegmentsProbe({
  act,
  ...handlers
}: {
  onChange: (value: Unit) => void;
  onRepeat?: (value: Unit) => void;
  keyboardFocusOnly?: boolean;
  act: (group: SegmentsView) => void;
}) {
  const { type, props } = SegmentedControl<Unit>({
    label: u("Show time as"),
    options,
    value: "frames",
    ...handlers,
  });
  act((type as (p: typeof props) => SegmentsView)(props));
  return null;
}

describe("SegmentedControl", () => {
  const segmented = (value: Unit | undefined) =>
    renderToStaticMarkup(
      h(SegmentedControl<Unit>, { label: u("Show time as"), options, value, onChange: () => {} }),
    );

  it("is a named radiogroup of radios; only the chosen one is a Tab stop", () => {
    const html = segmented("seconds");
    expect(html).toMatch(/<div role="radiogroup" aria-label="Show time as" class="k-seg"/);
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    expect(html).toMatch(/role="radio" aria-checked="true" tabindex="0"[^>]*>Seconds/);
    expect(html).toMatch(/role="radio" aria-checked="false" tabindex="-1"[^>]*>Frames/);
  });

  it("with no value (a stored one that can't be used) none is chosen, and Tab still reaches it", () => {
    const html = segmented(undefined);
    expect(html).not.toContain('aria-checked="true"');
    expect(html).toMatch(/aria-checked="false" tabindex="0"[^>]*>Frames/);
    // the narrow form: an empty entry that can't be chosen, so any choice is a change
    const select = renderToStaticMarkup(
      h(SegmentSelect<Unit>, { label: u("Unit"), options, value: undefined, onChange: () => {} }),
    );
    expect(select).toContain('<option value="" disabled="" selected=""></option>');
    expect(select.match(/selected=""/g)).toHaveLength(1);
  });

  it("tells an owner that asks when the chosen segment is pressed again, once per press", () => {
    const onChange = vi.fn();
    const onRepeat = vi.fn();
    const use = (act: (group: SegmentsView) => void, repeat = true) =>
      renderToStaticMarkup(h(SegmentsProbe, { onChange, act, ...(repeat && { onRepeat }) }));
    const press = (i: number) => (g: SegmentsView) => g.props.children[i]?.props.onChoose();
    const key = (name: string, preventDefault = vi.fn()) => {
      use((g) =>
        g.props.onKeyDown({ key: name, target: { dataset: { value: "frames" } }, preventDefault }),
      );
      return preventDefault;
    };
    use(press(0));
    expect(onRepeat.mock.calls).toEqual([["frames"]]);
    use(press(1)); // disabled
    use(press(0), false); // nobody asked: nothing, as before
    expect(onChange).not.toHaveBeenCalled();
    // Space and Enter are left to the button, which presses it
    for (const name of [" ", "Enter"]) expect(key(name)).not.toHaveBeenCalled();
    expect(onRepeat).toHaveBeenCalledOnce();
    // an arrow only changes the choice
    key("ArrowLeft");
    expect(onChange.mock.calls).toEqual([["seconds"]]);
    expect(onRepeat).toHaveBeenCalledOnce();
    // only the chosen one looks like it can be pressed again, and only when somebody asked
    const drawn = (value: Unit, more = {}) =>
      renderToStaticMarkup(
        h(SegmentedControl<Unit>, { label: u("Unit"), options, value, onChange, ...more }),
      ).match(/k-seg-item--repeat/g) ?? [];
    expect(drawn("frames", { onRepeat })).toHaveLength(1);
    expect(drawn("frames")).toHaveLength(0);
    expect(drawn("time", { onRepeat })).toHaveLength(0); // disabled
  });

  it("asked to, leaves its arrows to the app after a mouse click, never after Tab", () => {
    const onChange = vi.fn();
    /** Whether the control took the key. */
    const took = (how: "keyboard" | "pointer", more: object) => {
      const target = { dataset: { value: "frames" } };
      const preventDefault = vi.fn();
      noteFocus(target, how);
      const act = (g: SegmentsView) =>
        g.props.onKeyDown({ key: "ArrowLeft", target, preventDefault });
      renderToStaticMarkup(h(SegmentsProbe, { onChange, act, ...more }));
      return preventDefault.mock.calls.length > 0;
    };
    expect(took("pointer", { keyboardFocusOnly: true })).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(took("keyboard", { keyboardFocusOnly: true })).toBe(true);
    expect(took("pointer", {})).toBe(true);
    expect(onChange.mock.calls).toEqual([["seconds"], ["seconds"]]);
  });

  it("a disabled segment says so, and its reason is its tooltip and description", () => {
    const html = segmented("frames");
    expect(html).toMatch(/aria-disabled="true"[^>]*>Time/);
    expect(html).toContain('class="k-visually-hidden" aria-hidden="true">Set a frame rate first.');
  });

  it("arrow keys move to the next segment, wrapping; an enabled one is chosen, a disabled one only focused", () => {
    // a disabled segment takes focus (so its reason is heard and shown) but is not chosen
    expect(segmentKey(options, "frames", 1)).toEqual({ focus: "time", choose: false });
    expect(segmentKey(options, "time", 1)).toEqual({ focus: "seconds", choose: true });
    expect(segmentKey(options, "seconds", 1)).toEqual({ focus: "frames", choose: true });
    expect(segmentKey(options, "frames", -1)).toEqual({ focus: "seconds", choose: true });
    expect(segmentKey(options, "seconds", -1)).toEqual({ focus: "time", choose: false });
    expect(segmentKey(options, "time", -1)).toEqual({ focus: "frames", choose: true });
    const one = [options[0] as (typeof options)[number]];
    expect(segmentKey(one, "frames", 1)).toEqual({ focus: "frames", choose: false });
  });

  it("arrows with a modifier are left alone (they may be shortcuts)", () => {
    expect(segmentArrow({ key: "ArrowRight" })).toBe(1);
    expect(segmentArrow({ key: "ArrowUp" })).toBe(-1);
    expect(segmentArrow({ key: "ArrowRight", shiftKey: true })).toBe(0);
    expect(segmentArrow({ key: "ArrowLeft", ctrlKey: true })).toBe(0);
    expect(segmentArrow({ key: "ArrowDown", altKey: true })).toBe(0);
    expect(segmentArrow({ key: "ArrowDown", metaKey: true })).toBe(0);
    expect(segmentArrow({ key: "Enter" })).toBe(0);
  });

  it("a chosen segment keeps its chosen look when it is also disabled", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
    const rule = (sel: string) =>
      new RegExp(`\n${sel.replace(/[.[\]="]/g, "\\$&")}[^{]*[{]([^}]*)[}]`).exec(css)?.[1] ?? "";
    const chosen = rule('.k-seg-item[aria-checked="true"]');
    expect(chosen).toMatch(/background:\s*var\(--k-accent-fill\)/);
    expect(chosen).toMatch(/box-shadow:\s*var\(--k-shadow-seg-chosen\)/);
    const both = rule('.k-seg-item[aria-checked="true"][aria-disabled="true"]');
    expect(both).toMatch(/background:\s*var\(--k-accent-fill\)/);
    expect(both).toMatch(/box-shadow:\s*var\(--k-shadow-seg-chosen\)/);
    const tokens = readFileSync(new URL("../../src/ui/look/tokens.css", import.meta.url), "utf8");
    expect(tokens).toMatch(/--k-shadow-seg-chosen: inset 0 0 0 var\(--k-line-w\) var\(--k-dim\);/);
  });

  it("measures its cut titles again when the fonts finish loading (a title's width changes)", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (f: string) =>
      readFileSync(new URL(`../../src/ui/look/kit/${f}`, import.meta.url), "utf8");
    // each segment through the kit's one cut measure, and the select fallback's own
    const seg = read("SegmentedControl.tsx");
    expect(seg).toMatch(/useIsCut\(/);
    expect(seg).toMatch(/fonts\??\.addEventListener\(\s*"loadingdone"/);
    for (const src of [read("use-is-cut.ts"), seg]) {
      expect(src).toMatch(/fonts\??\.addEventListener\(\s*"loadingdone"/);
      expect(src).toMatch(/fonts\??\.removeEventListener\(\s*"loadingdone"/);
    }
    // made from the element's own window (host-window.ts)
    expect(read("use-is-cut.ts")).toMatch(/hostWindow\(el\)\.ResizeObserver/);
    expect(read("Notice.tsx")).toMatch(/useIsCut\(/);
  });

  it("the segments fit only while their whole box (border too) fits the cell", () => {
    expect(segmentsFit(200, 200)).toBe(true);
    expect(segmentsFit(200, 199)).toBe(true);
    // the 2 px of border past the room: the select
    expect(segmentsFit(200, 202)).toBe(false);
    // not laid out yet (no room): the segments
    expect(segmentsFit(0, 120)).toBe(true);
  });

  it("the select fallback keeps a disabled choice disabled, and the chosen one's reason heard", () => {
    const opts = [
      { value: "a", title: u("Fast") },
      { value: "b", title: u("Slow"), disabled: true, disabledReason: u("Needs a project") },
    ] as const;
    const html = (value: "a" | "b") =>
      renderToStaticMarkup(
        h(SegmentSelect<"a" | "b">, {
          label: u("Pace"),
          options: [...opts],
          value,
          onChange: () => {},
          describedBy: "row-desc",
        }),
      );
    expect(html("a")).toMatch(/<option value="b" disabled="">Slow<\/option>/);
    expect(html("a")).not.toContain("Needs a project");
    const chosen = html("b");
    const id = /<span id="([^"]+)"[^>]*>Needs a project<\/span>/.exec(chosen)?.[1];
    expect(id).toBeDefined();
    expect(chosen).toMatch(new RegExp(`aria-describedby="row-desc ${id}"`));
  });

  it("every segment has the width of the widest (one grid of equal columns)", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
    const rule = /\n\.k-seg \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/display:\s*inline-grid/);
    expect(rule).toMatch(/grid-auto-flow:\s*column/);
    // equal shares, which may shrink below their titles in a narrow column (cut with an ellipsis)
    expect(rule).toMatch(/grid-auto-columns:\s*minmax\(0,\s*1fr\)/);
    // the chosen segment is not bolder (a heavier weight would widen its text)
    const checked = /\n\.k-seg-item\[aria-checked="true"\][^{]*\{([^}]*)\}/.exec(css)?.[1];
    expect(checked).toBeDefined();
    expect(checked).not.toMatch(/font-weight/);
  });
});

describe("Menu checked item (Full Screen)", () => {
  const menu = (on: boolean) =>
    renderToStaticMarkup(
      h(Menu, {
        inline: true,
        at: { x: 0, y: 0 },
        label: u("View"),
        onClose: () => {},
        items: [
          { label: u("Zoom to Fit"), onSelect: () => {} },
          {
            label: u("Full Screen"),
            checked: on,
            toggle: true,
            shortcut: "F11",
            onSelect: () => {},
          },
        ],
      }),
    );
  it("is a menuitemcheckbox with aria-checked and the check mark when on", () => {
    expect(menu(true)).toMatch(/role="menuitemcheckbox"[^>]*aria-checked="true"/);
    expect(menu(true).match(/<svg/g)).toHaveLength(1);
    expect(menu(false)).toMatch(/role="menuitemcheckbox"[^>]*aria-checked="false"/);
    expect(menu(false)).not.toContain("<svg");
  });
  it("on and off lay out the same columns, so the item keeps its width; the check is an overlay", () => {
    const cols = (html: string) => html.match(/class="k-menu-label"|class="k-kbd"/g);
    expect(cols(menu(true))).toEqual(cols(menu(false)));
    // the check lies over the item's leading padding (kit.css), drawn only while on
    expect(menu(true)).toContain('class="k-menu-check"');
    expect(menu(false)).not.toContain("k-menu-check");
  });
});

describe("Announce", () => {
  it("clears the region before a repeated text, so a screen reader says it again", async () => {
    const { announceSteps } = await import("../../src/ui/look/kit/VisuallyHidden.js");
    expect(announceSteps({ n: 1, text: "Saved" }, { n: 2, text: "Saved" })).toEqual(["", "Saved"]);
  });

  it("sets a new text at once, and never re-says an unchanged event", async () => {
    const { announceSteps } = await import("../../src/ui/look/kit/VisuallyHidden.js");
    expect(announceSteps({ n: 1, text: "Saved" }, { n: 2, text: "Reset" })).toEqual(["Reset"]);
    expect(announceSteps({ n: 0, text: "" }, { n: 1, text: "Saved" })).toEqual(["Saved"]);
    expect(announceSteps({ n: 2, text: "Saved" }, { n: 2, text: "Saved" })).toEqual([]);
    expect(announceSteps({ n: 1, text: "" }, { n: 2, text: "" })).toEqual([]);
  });
});

describe("CardPicker", () => {
  type Id = "blank" | "example" | "reveal";
  const items = [
    { id: "blank" as const, name: u("Blank"), shape: { width: 1920, height: 1080 } },
    { id: "example" as const, name: u("Example"), shape: { width: 1080, height: 1920 } },
    {
      id: "reveal" as const,
      name: u("Product reveal, vertical"),
      shape: { width: 1080, height: 1920 },
    },
  ];
  const picker = (value: Id, shown: readonly (typeof items)[number][] = items) =>
    renderToStaticMarkup(
      h(CardPicker<Id>, {
        label: u("Start from"),
        items: shown,
        value,
        onChange: () => {},
        rowsFor: items.length,
        empty: u("No templates match"),
      }),
    );
  const radios = (html: string) => html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];

  it("is one named radiogroup with a radio per item; only the chosen one is checked and a Tab stop", () => {
    const html = picker("example");
    expect(html.match(/role="radiogroup"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Start from"');
    const all = radios(html);
    expect(all).toHaveLength(3);
    expect(all.filter((r) => r.includes('aria-checked="true"'))).toHaveLength(1);
    expect(all.filter((r) => r.includes('tabindex="0"'))).toHaveLength(1);
    const chosen = all.find((r) => r.includes('aria-checked="true"')) ?? "";
    expect(chosen).toContain('aria-label="Example"');
    expect(chosen).toContain('tabindex="0"');
  });

  it("names each radio by its full name, whatever the label shows", () => {
    const names = radios(picker("blank")).map((r) => /aria-label="([^"]*)"/.exec(r)?.[1]);
    expect(names).toEqual(["Blank", "Example", "Product reveal, vertical"]);
  });

  it("with the chosen item filtered out, the first shown card is the one Tab stop, unchecked", () => {
    const html = picker("blank", items.slice(1));
    const all = radios(html);
    expect(all).toHaveLength(2);
    expect(html).not.toContain('aria-checked="true"');
    expect(all.filter((r) => r.includes('tabindex="0"'))).toHaveLength(1);
    expect(all[0]).toContain('tabindex="0"');
    expect(all[0]).toContain('aria-label="Example"');
  });

  it("sets its column count from CARD_COLUMNS on its root", () => {
    const html = picker("blank");
    const root = /^<div[^>]*>/.exec(html)?.[0] ?? "";
    expect(root).toContain(`--k-cardpicker-cols:${CARD_COLUMNS}`);
  });

  it("shows the empty text and no radio when no item is shown", () => {
    const html = picker("blank", []);
    expect(html).toContain("No templates match");
    expect(html).not.toContain('role="radio"');
  });

  it("is always named: by label, or by labelledBy (then no aria-label)", () => {
    const html = renderToStaticMarkup(
      h(CardPicker<Id>, {
        labelledBy: "start-from",
        items,
        value: "blank",
        onChange: () => {},
        rowsFor: items.length,
      }),
    );
    expect(html).toContain('aria-labelledby="start-from"');
    expect(html).not.toContain('aria-label="Start from"');
    const common = { items, value: "blank" as Id, onChange: () => {}, rowsFor: 3 };
    // @ts-expect-error a group with no name
    h(CardPicker<Id>, common);
    // @ts-expect-error a name given twice
    h(CardPicker<Id>, { ...common, label: u("Start from"), labelledBy: "start-from" });
  });

  it("the group still holds the focus after a blur only when its card left the page", () => {
    const inside = (n: unknown) => n === "card2";
    // the focused card was removed (a filter, a list change): nothing named, the card gone
    expect(heldAfterBlur({ targetConnected: false, related: null, inside })).toBe(true);
    // a move to another card of the group
    expect(heldAfterBlur({ targetConnected: true, related: "card2", inside })).toBe(true);
    // a move out (Tab to the name field), or a script's blur to the page
    expect(heldAfterBlur({ targetConnected: true, related: "name", inside })).toBe(false);
    expect(heldAfterBlur({ targetConnected: true, related: null, inside })).toBe(false);
  });

  it("the focus fell out when it is on the page itself, nowhere, or outside the box", () => {
    const body = { b: 1 };
    const inside = (n: unknown) => n === "card";
    expect(focusFellOut(body, body, inside)).toBe(true);
    expect(focusFellOut(null, body, inside)).toBe(true);
    expect(focusFellOut("search", body, inside)).toBe(true);
    expect(focusFellOut("card", body, inside)).toBe(false);
  });

  it("autoFocus marks only the Tab stop card for its dialog to focus", () => {
    const html = renderToStaticMarkup(
      h(CardPicker<Id>, {
        label: u("Start from"),
        items,
        value: "example",
        onChange: () => {},
        rowsFor: 3,
        autoFocus: true,
      }),
    );
    const marked = radios(html).filter((r) => r.includes("data-autofocus"));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toContain('aria-label="Example"');
    expect(picker("example")).not.toContain("data-autofocus");
  });

  it("keeps the height of its rowsFor count when filtered (no shift)", () => {
    const rows = (html: string) => /--k-cardpicker-rows:([0-9.]+)/.exec(html)?.[1];
    expect(rows(picker("blank"))).toBe(rows(picker("blank", [])));
  });
});

/* The dialog layout both Settings and New Project use (lifted from Settings, #59). */
describe("DialogFoot", () => {
  const foot = (said: string | null) =>
    renderToStaticMarkup(
      h(DialogFoot, {
        said: said && h("span", { className: "said" }, said),
        saidProps: {
          className: "k-settings-said",
          "data-settings-said": said ? "done" : undefined,
        },
        children: [
          h("button", { key: "c", type: "button" }, "Cancel"),
          h("button", { key: "o", type: "button" }, "Create"),
        ],
      }),
    );

  it("is the feedback slot at the left, always there, then the actions in one group", () => {
    const html = foot(null);
    expect(html).toMatch(
      /^<div class="k-dialogfoot"><div class="k-dialogfoot-said k-settings-said"><\/div><div class="k-dialogfoot-actions"><button type="button">Cancel<\/button><button type="button">Create<\/button><\/div><\/div>$/,
    );
  });

  it("puts what it says in the slot, with the caller's hooks on it", () => {
    expect(foot("Saved")).toContain(
      '<div class="k-dialogfoot-said k-settings-said" data-settings-said="done"><span class="said">Saved</span></div>',
    );
  });
});

describe("HeaderRow", () => {
  it("a label, a search of fixed width and the reserved more spot", () => {
    const html = renderToStaticMarkup(
      h(HeaderRow, {
        label: u("Start From"),
        labelId: "start",
        search: h("input", { id: "q" }),
        searchWidth: "fixed",
      }),
    );
    expect(html).toBe(
      '<div class="k-headrow"><span id="start" class="k-headrow-label">Start From</span><div class="k-headrow-search k-headrow-search--fixed"><input id="q"/></div><span class="k-headrow-more" aria-hidden="true"></span></div>',
    );
  });

  it("with no search, holds the same room empty; with a more control, shows it there", () => {
    const html = renderToStaticMarkup(
      h(HeaderRow, {
        label: u("Start From"),
        labelId: "start",
        searchWidth: "fixed",
        more: h("button", { type: "button" }, "⋯"),
      }),
    );
    expect(html).toContain(
      '<div class="k-headrow-search k-headrow-search--fixed" aria-hidden="true"></div>',
    );
    expect(html).toContain('<span class="k-headrow-more"><button type="button">⋯</button></span>');
  });

  it("a search that fills a bar across the dialog (Settings), with the caller's placement class", () => {
    const html = renderToStaticMarkup(
      h(HeaderRow, {
        search: h("input"),
        more: h("button", { type: "button" }),
        bar: true,
        className: "k-settings-bar",
      }),
    );
    expect(html).toBe(
      '<div class="k-headrow k-headrow--bar k-settings-bar"><div class="k-headrow-search"><input/></div><span class="k-headrow-more"><button type="button"></button></span></div>',
    );
  });

  it("a lead control before the search, in the same row (Settings' App | Project)", () => {
    const html = renderToStaticMarkup(
      h(HeaderRow, {
        lead: h("div", { role: "radiogroup" }),
        search: h("input"),
        more: h("button", { type: "button" }),
        bar: true,
      }),
    );
    expect(html).toBe(
      '<div class="k-headrow k-headrow--bar"><div class="k-headrow-lead"><div role="radiogroup"></div></div><div class="k-headrow-search"><input/></div><span class="k-headrow-more"><button type="button"></button></span></div>',
    );
  });
});

describe("SearchField", () => {
  const search = (query: string) =>
    renderToStaticMarkup(
      h(SearchField, {
        label: u("Search Templates"),
        placeholder: u("Search templates"),
        query,
        onQuery: () => {},
        className: "k-settings-search",
        "data-settings-search": true,
      }),
    );

  it("is a searchbox named by its label, with its X's room always held", () => {
    const html = search("");
    expect(html).toMatch(
      /^<div class="k-searchfield k-settings-search" data-settings-search="true">/,
    );
    expect(html).toContain('role="searchbox"');
    expect(html).toContain('<span class="k-searchfield-clear"></span>');
    expect(html).not.toContain("Clear Search");
  });

  it("shows the X, named Clear Search, while it holds a query", () => {
    const html = search("exa");
    expect(html).toMatch(/<span class="k-searchfield-clear"><[^>]*aria-label="Clear Search"/);
  });
});

describe("TextField multiline", () => {
  const html = (multiline: boolean, value: string, mixed = false) =>
    renderToStaticMarkup(
      h(TextField, { label: u("Text"), value, mixed, multiline, onChange: () => {} }),
    );
  it("holds every line in a text area, named and marked as a one-line field is", () => {
    const area = html(true, "One\nTwo");
    expect(area).toMatch(/<textarea [^>]*>One\nTwo<\/textarea>/);
    const id = /<textarea [^>]*\bid="([^"]+)"/.exec(area)?.[1];
    expect(area).toContain(`for="${id}"`);
    expect(html(true, "", true)).toContain(`placeholder="${MIXED_MARK}"`);
  });
  it("is a one-line input without it", () => {
    expect(html(false, "One")).not.toContain("<textarea");
  });
});

describe("mixed values (several clips, different values: review C1, I2 A)", () => {
  it("a text field shows an empty box with the mixed mark, never one clip's text", () => {
    const html = renderToStaticMarkup(
      h(TextField, { label: u("Text"), value: "", mixed: true, onChange: () => {} }),
    );
    expect(html).toContain(`placeholder="${MIXED_MARK}"`);
    expect(html).toContain('value=""');
  });

  it("a switch says mixed, on neither side: a checkbox while mixed (review R2)", () => {
    // ARIA 1.2 has no mixed switch (it is read as off); a checkbox's mixed is read as such
    const mixed = renderToStaticMarkup(
      h(Toggle, { label: u("Loop"), checked: false, mixed: true, onChange: () => {} }),
    );
    expect(mixed).toMatch(/<button type="button" role="checkbox" aria-checked="mixed"/);
    const on = renderToStaticMarkup(
      h(Toggle, { label: u("Loop"), checked: true, onChange: () => {} }),
    );
    expect(on).toMatch(/<button type="button" role="switch" aria-checked="true"/);
  });

  it("a section header's switch is named by the section's title and says what it turns on", () => {
    const html = renderToStaticMarkup(
      h(SectionSwitch, {
        title: u("Clip"),
        tip: u("Clip on: drawn and heard"),
        checked: true,
        onChange: () => {},
      }),
    );
    const named = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(named).toBeTruthy();
    // the title takes no room; the switch shows only its track
    expect(html).toContain(`<span id="${named}" class="k-visually-hidden">Clip</span>`);
    expect(html).toMatch(/role="switch" aria-checked="true"/);
    // the tip, as the switch's tooltip (and its description)
    expect(html).toContain("k-tip-anchor");
    expect(html).toContain("Clip on: drawn and heard");
    const mixed = renderToStaticMarkup(
      h(SectionSwitch, {
        title: u("Clip"),
        tip: u("Clip on: drawn and heard"),
        checked: true,
        mixed: true,
        onChange: () => {},
      }),
    );
    expect(mixed).toMatch(/role="checkbox" aria-checked="mixed"/);
  });

  it("a fold header keeps its switch's column only when it has one, and its menu button last", () => {
    const head = (parts: object) =>
      renderToStaticMarkup(
        h(FoldHeader, { title: u("Shadow"), open: true, controls: "x", onToggle() {}, ...parts }),
      );
    expect(head({})).not.toMatch(/k-fold--switch|k-fold-more/);
    const html = head({ extra: h("i", { id: "switch" }), more: h("i", { id: "more" }) });
    expect(html).toContain("k-fold--switch");
    const at = ["k-fold-btn", 'id="switch"', "k-fold-badges", 'id="more"'].map((x) =>
      html.indexOf(x),
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((x, y) => x - y));
  });

  it("a select shows the mixed mark as an entry that can't be chosen", () => {
    const html = renderToStaticMarkup(
      h(Select, {
        label: u("Align"),
        value: "left",
        mixed: true,
        options: [
          { value: "left", label: u("Left") },
          { value: "right", label: u("Right") },
        ],
        onChange: () => {},
      }),
    );
    expect(html).toMatch(
      new RegExp(`<option value="" disabled="" selected="">${MIXED_MARK}</option>`),
    );
    expect(html).not.toMatch(/value="left" selected/);
  });
});

describe("a mixed mark is heard as Mixed, in every kind of control (review R5)", () => {
  /** The words of the element the markup's control (`tag`) names as its description. */
  const described = (html: string, tag: string): string[] => {
    const ids = new RegExp(`<${tag}[^>]*aria-describedby="([^"]+)"`).exec(html)?.[1] ?? "";
    return ids.split(" ").map((id) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? "");
  };
  it("a text field", () => {
    const html = renderToStaticMarkup(
      h(TextField, { label: u("Text"), value: "", mixed: true, onChange: () => {} }),
    );
    expect(described(html, "input")).toContain("Mixed");
    const one = renderToStaticMarkup(
      h(TextField, { label: u("Text"), value: "a", onChange: () => {} }),
    );
    expect(one).not.toContain("Mixed");
  });
  it("a select", () => {
    const html = renderToStaticMarkup(
      h(Select, {
        label: u("Align"),
        value: "left",
        mixed: true,
        options: [{ value: "left", label: u("Left") }],
        onChange: () => {},
      }),
    );
    expect(described(html, "select")).toContain("Mixed");
  });
  it("a colour's hex box", () => {
    const html = renderToStaticMarkup(
      h(ColorField, { name: u("Fill"), value: "#ff0000", mixed: true, onChange: () => {} }),
    );
    expect(described(html, 'input class="k-colorfield-hex"')).toContain("Mixed");
  });
});

describe("InlineNumber field: a prop's description (review I7)", () => {
  const field = (extra: Record<string, unknown>) =>
    renderToStaticMarkup(
      h(InlineNumber, {
        name: u("Blur"),
        value: 4,
        onCommit: () => {},
        error: { what: u("Not a number."), fix: u("Type a number.") },
        ...extra,
      }),
    );
  it("describes the box with the description, and the name gets its tooltip", () => {
    const html = field({ description: u("How soft the shadow's edge is.") });
    const desc = html.match(
      /<span id="([^"]+)" hidden="">How soft the shadow&#x27;s edge is\.<\/span>/,
    );
    expect(desc).not.toBeNull();
    expect(html).toContain(`aria-describedby="${desc?.[1]}"`);
    expect(html).toContain("k-tip-anchor");
  });
  it("without one, nothing extra", () => {
    const html = field({});
    expect(html).not.toContain("aria-describedby");
    expect(html).not.toContain("k-tip-anchor");
  });
});

describe("text in dialogs", () => {
  // Every in-window dialog is the kit's (look-kit.test.ts, the interactive elements guard).
  // Chromium's own style for an open modal is `user-select: text`, which undoes the page's `none`.
  it("the kit's dialog turns selection off again", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
    expect(/^\.k-dialog \{([^}]*)\}/m.exec(css)?.[1]).toMatch(/\buser-select: none;/);
  });
});
