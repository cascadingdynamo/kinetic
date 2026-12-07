/**
 * The overlay registry (#199): overlays plug in with `registerOverlay({ id, component })`, the
 * shell mounts every registered one (`Overlays`), and `setOverlay` opens only registered ids.
 * The guard at the end keeps App.tsx free of overlay names and every id `setOverlay` (or
 * `toggleOverlay`) is called with in src/ registered somewhere.
 */
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import {
  getOverlays,
  isOverlay,
  type OverlayId,
  registerOverlay,
} from "../../src/ui/commands/overlay-registry.js";
import {
  getOverlay,
  openPaletteAsk,
  setOverlay,
  toggleOverlay,
} from "../../src/ui/commands/overlays.js";
import { Overlays } from "../../src/ui/shell/Overlays.js";
import { MAIN_WINDOW } from "../../src/ui/window-scope.js";
import { stripComments, UI_DIR, uiSources } from "./look-scan.js";

const undo: (() => void)[] = [];
afterEach(() => {
  setOverlay(null);
  for (const off of undo.splice(0).reverse()) off();
});

/** A test overlay: it draws whether it is open. */
const id = (s: string) => s as OverlayId;
function testOverlay(name: string) {
  const component = ({ open }: { open: boolean }) =>
    createElement("i", { "data-overlay": name, "data-open": String(open) });
  return { id: id(name), component };
}
const add = (name: string) => {
  const off = registerOverlay(testOverlay(name));
  undo.push(off);
  return off;
};

describe("the overlay registry", () => {
  it("registers an overlay, refuses a second one with the same id, and disposes it", () => {
    const off = add("test.a");
    expect(isOverlay("test.a")).toBe(true);
    expect(getOverlays().map((o) => o.id)).toEqual(["test.a"]);
    expect(() => registerOverlay(testOverlay("test.a"))).toThrow(/already registered/);
    off();
    expect(isOverlay("test.a")).toBe(false);
    expect(getOverlays()).toEqual([]);
  });

  it("an old dispose never removes a newer registration of the id", () => {
    const off = add("test.a");
    off();
    add("test.a");
    off();
    expect(isOverlay("test.a")).toBe(true);
  });

  it("setOverlay and toggleOverlay open registered ids, one at a time", () => {
    add("test.a");
    add("test.b");
    setOverlay(id("test.a"));
    expect(getOverlay()).toBe("test.a");
    setOverlay(id("test.b"));
    expect(getOverlay()).toBe("test.b");
    toggleOverlay(id("test.b"));
    expect(getOverlay()).toBeNull();
    toggleOverlay(id("test.a"));
    expect(getOverlay()).toBe("test.a");
  });

  it("an unknown id is refused (it throws, as an unknown command does) and nothing changes", () => {
    add("test.a");
    setOverlay(id("test.a"));
    expect(() => setOverlay(id("test.nope"))).toThrow(/No overlay "test.nope"/);
    expect(() => toggleOverlay(id("test.nope"))).toThrow(/No overlay "test.nope"/);
    expect(getOverlay()).toBe("test.a");
  });

  it("the palette's ask stage opens only with the palette registered", () => {
    const ask = { title: "Go to Frame…" as never, values: [], at: 0 };
    expect(() => openPaletteAsk(ask, null)).toThrow(/No overlay "palette"/);
    expect(getOverlay()).toBeNull();
    add("palette");
    expect(openPaletteAsk(ask, null)).toBe(true);
    expect(getOverlay()).toBe("palette");
  });

  it("an overlay removed while open closes", () => {
    const off = add("test.a");
    setOverlay(id("test.a"));
    off();
    expect(getOverlay()).toBeNull();
  });
});

describe("the shell's overlays", () => {
  const html = () => renderToStaticMarkup(createElement(Overlays, { windowKey: MAIN_WINDOW }));

  it("mounts every registered overlay, open only while it is the open one", () => {
    add("test.a");
    add("test.b");
    expect(html()).toBe(
      '<i data-overlay="test.a" data-open="false"></i><i data-overlay="test.b" data-open="false"></i>',
    );
    setOverlay(id("test.b"));
    expect(html()).toBe(
      '<i data-overlay="test.a" data-open="false"></i><i data-overlay="test.b" data-open="true"></i>',
    );
    setOverlay(null);
    expect(html()).toContain('data-overlay="test.b" data-open="false"');
  });

  it("a removed overlay is no longer mounted", () => {
    const off = add("test.a");
    off();
    expect(html()).toBe("");
  });
});

describe("guard: overlays plug in through the registry", () => {
  const rel = (f: string) => relative(UI_DIR, f).split(sep).join("/");
  const sources = uiSources("script").map((f) => ({
    file: rel(f),
    code: stripComments(readFileSync(f, "utf8"), "ts"),
  }));
  const registered = new Set(
    sources.flatMap(({ code }) =>
      [...code.matchAll(/\bregisterOverlay\s*\(\s*\{\s*id:\s*["']([^"']+)["']/g)].map(
        (m) => m[1] as string,
      ),
    ),
  );
  const opened = sources.flatMap(({ file, code }) =>
    [...code.matchAll(/\b(?:setOverlay|toggleOverlay)\s*\(\s*["']([^"']+)["']/g)].map((m) => ({
      file,
      id: m[1] as string,
    })),
  );

  it("finds the built-in overlays' registrations and the ids opened", () => {
    expect([...registered]).toEqual(expect.arrayContaining(["palette", "shortcuts", "newProject"]));
    expect(opened.map((o) => o.id)).toEqual(expect.arrayContaining(["palette", "shortcuts"]));
  });

  it("every id setOverlay or toggleOverlay is called with is registered", () => {
    expect(opened.filter((o) => !registered.has(o.id))).toEqual([]);
  });

  it("App.tsx names no overlay component and passes no open flag by hand", () => {
    const app = readFileSync(join(UI_DIR, "shell", "App.tsx"), "utf8");
    const code = stripComments(app, "ts");
    expect(code).not.toMatch(/\b(?:Palette|ShortcutList|SettingsDialog)\b/);
    expect(code).not.toMatch(/\bopen=\{\s*overlay\s*===/);
    expect(code).toMatch(/<Overlays\s+windowKey=\{MAIN_WINDOW\}\s*\/>/);
  });

  it("catches the old shape", () => {
    const old = '<Palette open={overlay === "palette"} />';
    expect(old).toMatch(/\b(?:Palette|ShortcutList|SettingsDialog)\b/);
    expect('setOverlay("gone")').toMatch(/\b(?:setOverlay|toggleOverlay)\s*\(\s*["']([^"']+)["']/);
  });
});
