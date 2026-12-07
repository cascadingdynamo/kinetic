/** Contract: the read-only status item, built on api.project.get().readOnly. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { activateExtensions } from "../../src/ui/extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "../../src/ui/extensions/index.js";
import { readOnlyStatus } from "../../src/ui/extensions/read-only-status/index.js";
import { LockIcon } from "../../src/ui/look/icons.js";
import { statusItems } from "../../src/ui/shell/status-items.js";
import { useStore } from "../../src/ui/store.js";

const LABEL = "Read-only: this project is from a newer version of Kinetic";
const deps = { copyText: async () => {} };
const initial = useStore.getState();
let off: (() => void) | undefined;
beforeEach(() => useStore.setState(initial, true));
afterEach(() => {
  off?.();
  off = undefined;
});

function open(readOnly?: "newer-version"): void {
  const p: ProjectPayload = {
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { fps: 30, durationFrames: 10 }, tracks: [], assets: [] },
      componentCode: "",
      assets: [],
      ...(readOnly ? { readOnly } : {}),
    },
    problems: [],
    changed: [],
    reason: "open",
  };
  useStore.getState().applyPayload(p);
}

function render(): string {
  const r = activateExtensions([readOnlyStatus], deps);
  off = r.deactivate;
  const [item] = statusItems("right");
  if (!item) throw new Error("no status item");
  return renderToStaticMarkup(h(item.component, { api: item.api }));
}

/** The markup with the visually hidden copies of the words taken out: what is on screen. */
const onScreen = (html: string) =>
  html
    .replace(/<span[^>]*class="k-visually-hidden"[^>]*>[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, "");

describe("read-only-status extension", () => {
  it("sits right beside the sandbox shield, before the counts", () => {
    const r = activateExtensions(BUILT_IN_EXTENSIONS, deps);
    off = r.deactivate;
    expect(statusItems("right").map((i) => i.id)).toEqual([
      "sandbox-status.status",
      "read-only-status.status",
      "unsaved.status",
      "check-count.status",
    ]);
  });

  it("keeps its slot, empty and wordless, while the project can be changed (or none is open)", () => {
    for (const setup of [() => {}, () => open()]) {
      useStore.setState(initial, true);
      setup();
      const html = render();
      off?.();
      expect(html).toContain("data-badge-slot");
      expect(html).not.toContain("data-badge=");
      expect(html).not.toContain("aria-label");
      expect(onScreen(html)).toBe("");
    }
  });

  it("shows a lock badge while the project is from a newer Kinetic; the words are its name", () => {
    open("newer-version");
    const html = render();
    expect(html).toContain('data-badge="read-only"');
    const lock = renderToStaticMarkup(h(LockIcon, {}));
    const lockPath = /<path d="([^"]+)"/.exec(lock)?.[1];
    expect(lockPath).toBeTruthy();
    expect(html).toContain(`d="${lockPath}"`);
    expect(html).toContain(LABEL);
    // no visible words: a state badge, its words in the tooltip and accessible name only
    expect(onScreen(html)).toBe("");
  });

  it("is in the built-in list", () => {
    expect(BUILT_IN_EXTENSIONS.map((e) => e.id)).toContain("read-only-status");
  });
});
