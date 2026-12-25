/**
 * Which dropped files the page can have imported (`ui/preload.ts` with `main/app-import.ts`): the
 * preload hears a real drop itself and tells main its paths, so the page only says "import what was
 * dropped", during that drop. Electron and the window are stand-ins.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { KineticBridge } from "../../src/shared/bridge.js";

type Fn = (e: unknown, ...args: unknown[]) => unknown;
const on = vi.hoisted(() => ({ main: new Map<string, unknown>(), page: undefined as unknown }));
const sender = {};
const toMain = (channel: string, ...args: unknown[]) =>
  (on.main.get(channel) as Fn)({ sender }, ...args);
vi.mock("electron", () => ({
  BrowserWindow: {},
  dialog: {},
  contextBridge: { exposeInMainWorld: (_name: string, bridge: unknown) => (on.page = bridge) },
  ipcRenderer: { invoke: async (c: string, ...a: unknown[]) => toMain(c, ...a), send: toMain },
  // as Electron: a file made in the page has no path
  webUtils: { getPathForFile: (f: { onDisk?: string }) => f.onDisk ?? "" },
}));
const importFiles = vi.hoisted(() => vi.fn());
vi.mock("../../src/main/import-files.js", () => ({ importFiles }));

/** The preload's listeners: before every one of the page. */
const heard = new Map<string, (e: object) => void>();
vi.stubGlobal("window", {
  addEventListener(type: string, fn: (e: object) => void, capture: boolean) {
    if (capture) heard.set(type, fn);
  },
});
await import("../../src/ui/preload.js");
const { registerAppImport } = await import("../../src/main/app-import.js");
const { createJobs } = await import("../../src/main/jobs.js");

const photo = { onDisk: "/photos/a.png" };
/** Drops the files; whether the page's own listeners hear it. */
const dropped = (files: object[], isTrusted = true) => {
  const stop = vi.fn();
  heard.get("drop")?.({
    isTrusted,
    dataTransfer: { files },
    preventDefault() {},
    stopImmediatePropagation: stop,
  });
  return stop.mock.calls.length === 0;
};
/** A drag begins in the page, from an element that may leave the page before its end. */
const dragBegins = () => {
  const target = new EventTarget();
  heard.get("dragstart")?.({ type: "dragstart", isTrusted: true, target });
  return target;
};
const imports = () => (on.page as KineticBridge).imports;
const run = async () => {
  importFiles.mockClear();
  const r = await imports().run(1, 7, "drop");
  return importFiles.mock.calls[0]?.[0].files ?? (!r.ok && r.problem.code);
};

beforeEach(() => {
  vi.useFakeTimers();
  importFiles.mockResolvedValue({ ok: true, files: [], refused: [] });
  registerAppImport({
    handle: (channel, fn) => on.main.set(channel, fn),
    listen: (channel, fn) => on.main.set(channel, fn),
    requireUi: () => {},
    fromUi: () => true,
    jobs: createJobs(),
    folderOf: () => "/project",
    writesDone: async () => {},
    lookAgain: () => {},
  });
});
afterEach(() => vi.useRealTimers());

it("imports what was dropped, during that drop and once", async () => {
  dropped([photo, {}, { onDisk: "/photos/b.png" }]);
  expect(await run()).toEqual(["/photos/a.png", "/photos/b.png"]);
  expect(await run()).toBe("import.notChosen");
  dropped([photo]);
  vi.runAllTimers();
  expect(await run()).toBe("import.notChosen");
});

it("hears no drop that a script made, and nothing in one of files made in the page", async () => {
  dropped([photo], false);
  expect(await run()).toBe("import.notChosen");
  dropped([{}]);
  expect(await run()).toBe("import.notChosen");
});

it("hears no files in a drop of a drag that began in the page", async () => {
  dragBegins();
  expect(dropped([photo])).toBe(false);
  expect(await run()).toBe("import.notChosen");
  // text dragged into a field is the page's own business
  expect(dropped([])).toBe(true);
  // a script can't say that the drag is over
  for (const type of ["dragend", "pointerup", "pointerdown"])
    heard.get(type)?.({ isTrusted: false });
  expect(dropped([photo])).toBe(false);
  heard.get("pointerup")?.({ isTrusted: true });
});

it.each([
  ["it ended", () => heard.get("dragend")?.({ isTrusted: true })],
  // the page called it off as it began: no dragend comes, the button's release does
  ["it was called off", () => heard.get("pointerup")?.({ isTrusted: true })],
  ["the user presses again", () => heard.get("pointerdown")?.({ isTrusted: true })],
])("hears a drop from outside after a drag of the page: %s", async (_how, ends) => {
  dragBegins();
  ends();
  expect(dropped([photo])).toBe(true);
  expect(await run()).toEqual(["/photos/a.png"]);
});

it("hears the end of a drag whose element has left the page", async () => {
  const add = vi.spyOn(EventTarget.prototype, "addEventListener");
  dragBegins();
  const end = add.mock.calls.find(([type]) => type === "dragend")?.[1] as (e: object) => void;
  add.mockRestore();
  end({ isTrusted: true });
  expect(dropped([photo])).toBe(true);
  expect(await run()).toEqual(["/photos/a.png"]);
});

it("gives the page no function that takes a path or a file to import", () => {
  expect(Object.keys(imports()).sort()).toEqual(
    ["cancel", "choose", "onJobs", "onWrite", "run", "written"].sort(),
  );
});
