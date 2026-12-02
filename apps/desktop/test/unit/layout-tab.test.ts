/**
 * A dock tab is built from kit parts: one React root per tab renders the title, an empty badge
 * slot and the kit close button. The root goes when Dockview disposes the tab, so opening and
 * closing panels leaks no roots.
 *
 * There is no DOM here: `createRoot` is replaced by a counting fake, and DockTabContent's markup
 * is checked with the server renderer.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeRoot {
  rendered: { props: Record<string, unknown> } | null;
  unmounted: boolean;
}
const roots: FakeRoot[] = [];

vi.mock("react-dom/client", () => ({
  createRoot: () => {
    const r: FakeRoot = { rendered: null, unmounted: false };
    roots.push(r);
    return {
      render: (el: { props: Record<string, unknown> }) => {
        r.rendered = el;
      },
      unmount: () => {
        r.unmounted = true;
      },
    };
  },
}));

const { BadgeBoundary, DockTabContent, liveTabRoots } = await import(
  "../../src/ui/layout/DockTabContent.js"
);

/** A stand-in for the few element members KTab uses. */
function fakeElement() {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    className: "",
    innerHTML: "",
    dataset: {} as Record<string, string>,
    listeners,
    addEventListener(t: string, f: (e: unknown) => void) {
      listeners.set(t, (listeners.get(t) ?? new Set()).add(f));
    },
    removeEventListener(t: string, f: (e: unknown) => void) {
      listeners.get(t)?.delete(f);
    },
    querySelector: () => null,
    /** Dockview's `.dv-tab` holding it, once a test puts it in one. */
    parentElement: null as FakeTab | null,
  };
}
/** Dockview's tab element, as far as KTab names it. */
function fakeTab() {
  const attrs = new Map<string, string>();
  return {
    classList: { contains: (c: string) => c === "dv-tab" },
    getAttribute: (n: string) => attrs.get(n) ?? null,
    setAttribute: (n: string, v: string) => void attrs.set(n, v),
  };
}
type FakeTab = ReturnType<typeof fakeTab>;
type Fake = ReturnType<typeof fakeElement>;

beforeEach(() => {
  vi.stubGlobal("document", { createElement: () => fakeElement() });
});
afterEach(() => {
  vi.unstubAllGlobals();
  roots.length = 0;
});

const { KTab, tabName } = await import("../../src/ui/layout/dockview-adapter.js");

/** Dockview's init parameters, as far as KTab reads them. */
function params(id: string, title: string) {
  let titleListener: ((e: { title: string }) => void) | null = null;
  const closed = vi.fn();
  const p = {
    api: {
      id,
      close: closed,
      group: { api: { isMaximized: () => false, maximize: vi.fn() } },
      onDidTitleChange: (f: (e: { title: string }) => void) => {
        titleListener = f;
        return { dispose: () => (titleListener = null) };
      },
    },
    containerApi: { exitMaximizedGroup: vi.fn() },
    title,
  };
  return { p, closed, rename: (t: string) => titleListener?.({ title: t }) };
}

/** Badge components for the slot tests: one that draws nothing, and two distinct ones. */
const Nothing = () => null;
const A = () => null;
const B = () => null;

const flush = () => new Promise<void>((r) => queueMicrotask(r));

describe("DockTabContent", () => {
  const html = renderToStaticMarkup(
    createElement(DockTabContent, { panelId: "preview", title: "Preview", onClose: () => {} }),
  );

  it("shows the title where the look reads it", () => {
    expect(html).toMatch(/<span class="k-tab-title">Preview<\/span>/);
  });

  it("has an empty badge slot after the title", () => {
    expect(html).toMatch(/k-tab-title">Preview<\/span><span class="k-tab-slot"><\/span>/);
  });

  it("closes with the kit's small icon button, named for its panel, out of the Tab order", () => {
    const button = /<button[^>]*>/.exec(html)?.[0] ?? "";
    expect(button).toMatch(/class="k-iconbtn k-iconbtn--sm"/);
    expect(button).toMatch(/aria-label="Close Preview"/);
    expect(button).toMatch(/tabindex="-1"/);
    expect(html).toMatch(/<svg[^>]*class="k-icon k-icon--sm"/);
  });

  it("puts a panel's badge in the slot", () => {
    const withBadge = renderToStaticMarkup(
      createElement(DockTabContent, {
        panelId: "t.badged",
        title: "Badged",
        onClose: () => {},
        slot: createElement("i", null, "B"),
      }),
    );
    expect(withBadge).toMatch(/<span class="k-tab-slot k-tab-slot--held"><i>B<\/i><\/span>/);
  });

  it("holds the slot's room for a panel with a badge, even when the badge draws nothing", () => {
    const html = renderToStaticMarkup(
      createElement(DockTabContent, {
        panelId: "t.badged",
        title: "Badged",
        onClose: () => {},
        slot: createElement(Nothing),
      }),
    );
    expect(html).toMatch(/<span class="k-tab-slot k-tab-slot--held"><\/span>/);
  });

  it("has no tooltip on the close button (a close X needs none; the owner's call)", () => {
    expect(html).not.toMatch(/k-tip-anchor|role="tooltip"|title=/);
  });
});

describe("KTab", () => {
  it("renders DockTabContent with the panel's title, and follows a rename", () => {
    const tab = new KTab(false, { menu: () => {} });
    const { p, closed, rename } = params("preview", "Preview");
    tab.init(p as never);
    const el = tab.element as unknown as Fake;
    expect(el.className).toBe("k-tab");
    expect(el.dataset.panel).toBe("preview");
    expect(roots).toHaveLength(1);
    const props = roots[0]?.rendered?.props as unknown as { title: string; onClose(): void };
    expect(props.title).toBe("Preview");
    props.onClose();
    expect(closed).toHaveBeenCalledOnce();
    rename("Program");
    expect(roots[0]?.rendered?.props.title).toBe("Program");
    tab.dispose();
  });

  it("leaves no root after dispose", async () => {
    const before = liveTabRoots();
    const tab = new KTab(false, { menu: () => {} });
    tab.init(params("preview", "Preview").p as never);
    expect(liveTabRoots()).toBe(before + 1);
    tab.dispose();
    await flush();
    expect(roots[0]?.unmounted).toBe(true);
    expect(liveTabRoots()).toBe(before);
    const el = tab.element as unknown as Fake;
    expect([...el.listeners.values()].every((s) => s.size === 0)).toBe(true);
  });

  it("50 open and close cycles leave no root", async () => {
    const before = liveTabRoots();
    for (let i = 0; i < 50; i++) {
      const tab = new KTab(false, { menu: () => {} });
      tab.init(params(`p${i}`, `Panel ${i}`).p as never);
      tab.dispose();
    }
    await flush();
    expect(roots).toHaveLength(50);
    expect(roots.every((r) => r.unmounted)).toBe(true);
    expect(liveTabRoots()).toBe(before);
  });

  it("a second dispose does not unmount twice", async () => {
    const before = liveTabRoots();
    const tab = new KTab(false, { menu: () => {} });
    tab.init(params("preview", "Preview").p as never);
    tab.dispose();
    tab.dispose();
    await flush();
    expect(liveTabRoots()).toBe(before);
  });

  it("an inert tab (the hidden twins) mounts no root", () => {
    const tab = new KTab(true);
    tab.init(params("preview", "Preview").p as never);
    expect(roots).toHaveLength(0);
    tab.dispose();
  });

  it("names Dockview's tab with the title and the badge's words, and keeps them on a rename", () => {
    const badge = createElement("i");
    const tab = new KTab(false, {
      menu: () => {},
      slot: (id) => (id === "checks" ? badge : null),
    });
    const { p, rename } = params("checks", "Live Checks");
    const dv = fakeTab();
    dv.setAttribute("aria-label", "Live Checks");
    (tab.element as unknown as Fake).parentElement = dv;
    tab.init(p as never);
    const props = () =>
      roots[0]?.rendered?.props as unknown as { slot: unknown; onWords(w: string): void };
    expect(props().slot).toBe(badge);
    props().onWords("2 errors, 3 warnings");
    expect(dv.getAttribute("aria-label")).toBe("Live Checks, 2 errors, 3 warnings");
    // Dockview sets the bare title on a rename (its own listener); the words stay
    dv.setAttribute("aria-label", "Checks");
    rename("Checks");
    expect(dv.getAttribute("aria-label")).toBe("Checks, 2 errors, 3 warnings");
    props().onWords("");
    expect(dv.getAttribute("aria-label")).toBe("Checks");
    expect(tabName(tab.element as never)).toBe("Checks");
    tab.dispose();
  });

  it("a panel without a badge gets none, and its name is its title", () => {
    const tab = new KTab(false, { menu: () => {}, slot: () => null });
    tab.init(params("preview", "Preview").p as never);
    expect(roots[0]?.rendered?.props.slot).toBeNull();
    expect(tabName(tab.element as never)).toBe("Preview");
    tab.dispose();
  });

  it("re-reads the badge when the panel registry changes", () => {
    let current: unknown = createElement("i");
    let changed: (() => void) | null = null;
    const tab = new KTab(false, {
      menu: () => {},
      slot: () => current as never,
      onSlotsChange: (cb) => {
        changed = cb;
        return () => (changed = null);
      },
    });
    tab.init(params("t.badged", "Badged").p as never);
    expect(roots[0]?.rendered?.props.slot).toBe(current);
    current = createElement("b");
    (changed as unknown as () => void)();
    expect(roots[0]?.rendered?.props.slot).toBe(current);
    tab.dispose();
    expect(changed).toBeNull();
  });
});

describe("BadgeBoundary", () => {
  it("gives a new badge component a fresh try after one failed", () => {
    const same = BadgeBoundary.getDerivedStateFromProps(
      { panelId: "p", kind: A, children: null },
      { failed: true, kind: A },
    );
    expect(same).toBeNull();
    expect(
      BadgeBoundary.getDerivedStateFromProps(
        { panelId: "p", kind: B, children: null },
        { failed: true, kind: A },
      ),
    ).toEqual({ failed: false, kind: B });
  });
});
