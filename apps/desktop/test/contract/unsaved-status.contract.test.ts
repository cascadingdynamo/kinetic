/**
 * Contract: api.project.get().unsaved and the unsaved status item (plan Task 20). A change main
 * couldn't write for a disk error stays on screen, unsaved: the snapshot counts it, and the status
 * bar shows a badge (its words in the tooltip and accessible name) that runs Retry Save.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { activateExtensions, createKineticApi } from "../../src/ui/extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "../../src/ui/extensions/index.js";
import { unsavedStatus } from "../../src/ui/extensions/unsaved/index.js";
import { applyBatch, clearHistory, discardUnsaved, gatePayload } from "../../src/ui/history.js";
import { UnsavedIcon } from "../../src/ui/look/icons.js";
import { statusItems } from "../../src/ui/shell/status-items.js";
import { useStore } from "../../src/ui/store.js";

const deps = { copyText: async () => {} };
const initial = useStore.getState();
let off: (() => void) | undefined;

beforeEach(() => {
  useStore.setState(initial, true);
  clearHistory();
  vi.stubGlobal("window", {
    kinetic: {
      project: {
        applyBatch: vi.fn(async () => ({
          problem: { key: "project.write.diskFull" },
          reason: "the disk is full",
          code: "ENOSPC",
        })),
      },
      output: { append: vi.fn(async () => {}) },
    },
  });
});
afterEach(() => {
  off?.();
  off = undefined;
  clearHistory();
  vi.unstubAllGlobals();
});

function open(): void {
  const p: ProjectPayload = {
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { fps: 30, durationFrames: 10 }, tracks: [], assets: [] },
      componentCode: "",
      assets: [],
    },
    problems: [],
    changed: [],
    reason: "open",
    writes: 0,
  };
  gatePayload(p, (q) => useStore.getState().applyPayload(q));
}

const keepOne = () =>
  applyBatch([{ type: "setProjectPref", payload: { id: "test.prefs.a", value: 1 } }], {
    by: "you",
  });

function render(): string {
  const r = activateExtensions([unsavedStatus], deps);
  off = r.deactivate;
  const [item] = statusItems("right");
  if (!item) throw new Error("no status item");
  return renderToStaticMarkup(h(item.component, { api: item.api }));
}

const onScreen = (html: string) =>
  html
    .replace(/<span[^>]*class="k-visually-hidden"[^>]*>[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, "");

describe("api.project.get().unsaved", () => {
  it("is 0 while every change is saved, counts the ones a disk error kept, and tells subscribers", async () => {
    open();
    const api = createKineticApi("ext");
    expect(api.project.get()?.unsaved).toBe(0);
    const heard = vi.fn();
    off = api.project.subscribe(heard);
    await keepOne();
    expect(api.project.get()?.unsaved).toBe(1);
    expect(heard).toHaveBeenCalled();
    await discardUnsaved();
    expect(api.project.get()?.unsaved).toBe(0);
  });
});

describe("unsaved status extension", () => {
  it("sits after the read-only lock, before the counts", () => {
    const r = activateExtensions(BUILT_IN_EXTENSIONS, deps);
    off = r.deactivate;
    expect(statusItems("right").map((i) => i.id)).toEqual([
      "sandbox-status.status",
      "read-only-status.status",
      "unsaved.status",
      "check-count.status",
    ]);
  });

  it("keeps its slot, empty and wordless, while everything is saved", () => {
    open();
    const html = render();
    expect(html).toContain("data-badge-slot");
    expect(html).not.toContain("data-badge=");
    expect(html).not.toContain("aria-label");
    expect(onScreen(html)).toBe("");
  });

  it("shows a badge button while changes are unsaved: its words are its name, no visible text", async () => {
    open();
    await keepOne();
    const html = render();
    expect(html).toContain('data-badge="unsaved"');
    const icon = renderToStaticMarkup(h(UnsavedIcon, {}));
    const d = /<path d="([^"]+)"/.exec(icon)?.[1];
    expect(d).toBeTruthy();
    expect(html).toContain(`d="${d}"`);
    expect(html).toContain("<button");
    expect(html).toContain('aria-label="1 change isn&#x27;t saved to project.json"');
    expect(onScreen(html)).toBe("");
  });

  it("is in the built-in list", () => {
    expect(BUILT_IN_EXTENSIONS.map((e) => e.id)).toContain("unsaved");
  });
});
