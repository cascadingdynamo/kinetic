/** The Snapshots dialog asks for a preview at the Preview's playhead. There is no DOM here: React's
    hooks are replaced by a small stand-in. */
import type { ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { getOverlays } from "../../src/ui/commands/overlay-registry.js";
import { registerSnapshotsOverlay } from "../../src/ui/snapshots/SnapshotsDialog.js";
import { useStore } from "../../src/ui/store.js";

type Hook = { value?: unknown; deps?: unknown[] };
const page = vi.hoisted(() => ({ hooks: [] as unknown[], at: 0, effects: [] as (() => void)[] }));
const previewFrame = vi.hoisted(() => vi.fn(async (..._: unknown[]) => null));
vi.mock("../../src/ui/snapshots/preview.js", () => ({ previewFrame }));
vi.mock("react", async (original) => {
  const hook = (first: () => Hook) => {
    page.hooks[page.at] ??= first();
    return page.hooks[page.at++] as Hook;
  };
  return {
    ...(await original<object>()),
    useState(first: unknown) {
      const h = hook(() => ({ value: typeof first === "function" ? first() : first }));
      return [h.value, (v: unknown) => (h.value = v)];
    },
    // every element is there
    useRef: (current: unknown) => hook(() => ({ value: { current: current ?? {} } })).value,
    useId: () => "id",
    useEffect(run: () => void, deps: unknown[]) {
      const h = hook(() => ({}));
      if (h.deps && deps.every((d, i) => Object.is(d, h.deps?.[i]))) return;
      h.deps = deps;
      page.effects.push(run);
    },
  };
});
vi.mock("../../src/ui/store.js", async (original) => {
  const real = await original<typeof import("../../src/ui/store.js")>();
  const pick = (f: (s: unknown) => unknown) => f(real.useStore.getState());
  return { ...real, useStore: Object.assign(pick, real.useStore) };
});

const initial = useStore.getState();
afterEach(() => {
  useStore.setState(initial, true);
  vi.unstubAllGlobals();
});

it("says at which frame rate the playhead's frame counts", async () => {
  const listSnapshots = async () => [{ name: "one", time: 0, edits: null }];
  vi.stubGlobal("window", { kinetic: { project: { listSnapshots } } });
  useStore.setState((s) => ({
    playback: { ...s.playback, frame: 40 },
    project: { dir: "/p", fps: 60, length: 100 } as never,
  }));
  const off = registerSnapshotsOverlay();
  const overlay = getOverlays().find((o) => o.id === "snapshots");
  const Open = overlay?.component as (p: { open: boolean }) => ReactElement;
  const dialog = Open({ open: true }).type as (p: object) => unknown;
  for (let i = 0; i < 2; i++) {
    page.at = 0;
    dialog({});
    for (const run of page.effects.splice(0)) run();
    await Promise.resolve();
  }
  off();
  expect(previewFrame.mock.calls.map((c) => c.slice(0, 2))).toEqual([
    ["one", { frame: 40, fps: 60 }],
  ]);
});
