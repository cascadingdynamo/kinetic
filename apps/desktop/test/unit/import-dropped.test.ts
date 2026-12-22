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

let drop: (e: object) => void;
vi.stubGlobal("window", {
  addEventListener(type: string, fn: typeof drop, capture: boolean) {
    // before every listener of the page
    if (type === "drop" && capture) drop = fn;
  },
});
await import("../../src/ui/preload.js");
const { registerAppImport } = await import("../../src/main/app-import.js");
const { createJobs } = await import("../../src/main/jobs.js");

const photo = { onDisk: "/photos/a.png" };
const dropped = (files: object[], isTrusted = true) => drop({ isTrusted, dataTransfer: { files } });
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

it("gives the page no function that takes a path or a file to import", () => {
  expect(Object.keys(imports()).sort()).toEqual(
    ["cancel", "choose", "onJobs", "onWrite", "run", "written"].sort(),
  );
});
