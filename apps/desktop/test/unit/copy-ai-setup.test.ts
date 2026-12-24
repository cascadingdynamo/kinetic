/**
 * Copy AI App Setup (#429), all but the real window: main puts the block of the open project on
 * the clipboard (the same one `kinetic mcp --config` prints), the page never gets it, the command
 * says how it went, and the Agents section offers it. The project session is faked. The real
 * clipboard is in `test/integration/app-settings.test.ts`.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acrossIpc } from "../helpers/across-ipc.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const writeText = vi.hoisted(() => vi.fn());
const access = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  access,
}));

vi.mock("electron", () => ({
  app: {},
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: () => {},
    removeAllListeners: () => {},
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: { writeText },
  dialog: {},
  shell: {},
}));
vi.mock("../../src/main/project-session.js", () => {
  class FakeSession {
    constructor(readonly dir: string) {}
    static async open(dir: string, send: (p: unknown) => void) {
      send({ dir, name: "p", load: {}, problems: [], changed: [], reason: "open", writes: 0 });
      return new FakeSession(dir);
    }
    readonly openedBytes = null;
    close() {}
    async whenRead() {}
  }
  return { ProjectSession: FakeSession };
});

const { runCli } = await import("../../src/main/cli.js");
const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { CodedError } = await import("../../src/shared/coded-error.js");
const { ownSetupBlock } = await import("../../src/main/mcp/projects.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
const { runCommand } = await import("../../src/ui/commands/registry.js");
const { routeFeedback } = await import("../../src/ui/settings/feedback.js");
const { ActionRow, actionsFound } = await import("../../src/ui/settings/SettingsView.js");
const { inSettings } = await import("../../src/ui/settings/window-key.js");
const { useStore } = await import("../../src/ui/store.js");
const { setWindowScope } = await import("../../src/ui/window-scope.js");

const COPY = "app.copyAiSetup";

describe("main", () => {
  const mainFrame = {};
  const wc = { mainFrame, isDestroyed: () => false, send: () => {} };
  const ui = { sender: wc, senderFrame: mainFrame };
  const call = (e: unknown, channel: string, ...args: unknown[]) =>
    Promise.resolve().then(() => handlers.get(channel)?.(e, ...args));
  let home: string;
  let project: string;
  let dispose: () => void;
  let finishSnapshots: () => Promise<void>;

  beforeEach(async () => {
    handlers.clear();
    writeText.mockReset();
    home = realTempDir("kinetic-setup-home-");
    project = realTempDir("kinetic-setup-");
    writeFileSync(join(project, "project.json"), "{}");
    ({ dispose, finishSnapshots } = registerBridgeHandlers({
      settings: new SettingsService(await SettingsStores.load(home, {})),
      getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    }));
  });
  afterEach(async () => {
    await finishSnapshots(); // the opening copy may still be at work in the folder
    dispose();
    rmSync(home, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  });

  it("copies the block the command prints, and answers the page nothing", async () => {
    await call(ui, "project:open", project);
    expect(await call(ui, "project:copyAiSetup")).toBeUndefined();
    expect(writeText.mock.calls).toEqual([[await ownSetupBlock([project])]]);
    const { kinetic } = JSON.parse(writeText.mock.calls[0]?.[0]).mcpServers;
    expect(kinetic.args.slice(-2)).toEqual(["mcp", project]);
  });

  it("copies nothing with no project open, for another page, or when the folder is gone", async () => {
    await expect(call(ui, "project:copyAiSetup")).rejects.toThrow(/Open a project/);
    await call(ui, "project:open", project);
    await expect(call({ sender: wc, senderFrame: {} }, "project:copyAiSetup")).rejects.toThrow(
      /Kinetic window/,
    );
    await finishSnapshots();
    rmSync(project, { recursive: true });
    await expect(call(ui, "project:copyAiSetup")).rejects.toThrow(/no folder/);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("a clipboard that refuses is an error, not a silent success", async () => {
    await call(ui, "project:open", project);
    writeText.mockImplementation(() => {
      throw new Error("busy");
    });
    await expect(call(ui, "project:copyAiSetup")).rejects.toThrow("busy");
  });

  it.each([
    ["darwin", "EROFS", false],
    ["darwin", "EACCES", true],
    ["darwin", "EPERM", true],
    // an AppImage always runs from a read-only place, and names its own file instead
    ["linux", "EROFS", true],
  ])("on %s, with its program's place answering %s: copies %s", async (platform, code, copies) => {
    const real = process.platform;
    await call(ui, "project:open", project);
    Object.defineProperty(process, "platform", { value: platform });
    access.mockRejectedValue(Object.assign(new Error(code), { code }));
    try {
      const copied = call(ui, "project:copyAiSetup");
      if (copies) await copied;
      else {
        await expect(copied).rejects.toMatchObject({ code: "appNotInstalled" });
        // the command refuses too, in plain words
        const err = vi.spyOn(process.stderr, "write").mockImplementation((_, ...more) => {
          for (const done of more) if (typeof done === "function") done();
          return true;
        });
        const diag = { log: () => {}, reportCrash: async () => undefined } as never;
        const exit = await runCli(["mcp", project, "--config"], diag);
        const said = err.mock.calls.map(([x]) => String(x)).join("");
        err.mockRestore();
        expect(exit).not.toBe(0);
        expect(said).toContain("mcp: Kinetic runs from a place that won't last");
      }
    } finally {
      Object.defineProperty(process, "platform", { value: real });
      access.mockReset();
    }
    expect(writeText).toHaveBeenCalledTimes(copies ? 1 : 0);
  });
});

describe("the page", () => {
  const copyAiSetup = vi.fn(async () => {});
  let off: () => void;
  const open = (on: boolean) =>
    useStore.setState({ project: on ? ({ load: { project: {} } } as never) : null, toasts: [] });
  beforeEach(() => {
    copyAiSetup.mockReset();
    vi.stubGlobal("window", { kinetic: { project: { copyAiSetup } } });
    const offCommands = registerDefaultCommands();
    // Settings' window is open
    const offScope = setWindowScope({
      current: () => "main",
      kindOf: (key) => key,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
    off = () => {
      offScope();
      offCommands();
    };
    open(true);
  });
  afterEach(() => {
    off();
    open(false);
    vi.unstubAllGlobals();
  });

  it("says in Settings' footer that it was copied, or that it wasn't and what to do", async () => {
    const said: unknown[] = [];
    const stop = routeFeedback((f) => said.push(f), "settings");
    try {
      await inSettings(() => runCommand(COPY));
      copyAiSetup.mockRejectedValue(new Error("busy"));
      await inSettings(() => runCommand(COPY));
    } finally {
      stop();
    }
    expect(said).toEqual([
      { kind: "done", tone: "info", text: "AI app setup copied" },
      {
        kind: "failed",
        error: {
          what: "Couldn't copy the AI app setup.",
          fix: "Check that the project folder is still there, then try again.",
        },
      },
    ]);
    expect(useStore.getState().toasts).toEqual([]);
  });

  it("says it in a toast when run from the palette", async () => {
    await runCommand(COPY);
    expect(useStore.getState().toasts.map((x) => x.text)).toEqual(["AI app setup copied"]);
  });

  it("a Kinetic that has to be moved first says so", async () => {
    copyAiSetup.mockRejectedValue(acrossIpc(new CodedError("appNotInstalled", {}, "x")));
    await runCommand(COPY);
    expect(useStore.getState().toasts.map((x) => x.text)).toEqual([
      expect.stringContaining("Move Kinetic to the Applications folder, then try again."),
    ]);
  });

  it("the button runs it as Settings' own, so its footer says the result", async () => {
    const said: unknown[] = [];
    const stop = routeFeedback((f) => said.push(f), "settings");
    type Node = ReactElement<{ onClick?: () => void; children?: Node | Node[] }> | undefined;
    const clickOf = (n: Node): (() => void) | undefined =>
      n && (n.props?.onClick ?? [n.props?.children].flat().map(clickOf).find(Boolean));
    try {
      clickOf(ActionRow({ id: COPY }) as Node)?.();
      await vi.waitFor(() => expect(said).toHaveLength(1));
    } finally {
      stop();
    }
    expect(useStore.getState().toasts).toEqual([]);
  });

  const button = () => renderToStaticMarkup(createElement(ActionRow, { id: COPY }));
  it("is a button named by its command; with no project it is greyed, still a Tab stop", () => {
    expect(button()).toContain("Copy AI App Setup</button>");
    // the class settings.css sets a section's actions apart by
    expect(button()).toContain('class="k-settings-row k-settings-action"');
    expect(button()).not.toContain("aria-disabled");
    open(false);
    expect(button()).toContain('aria-disabled="true"');
    expect(button()).not.toContain(" disabled");
    expect(button()).toContain("Open a project first");
  });

  it("is in the same place in the page either way, so it keeps the focus", () => {
    const around = () => button().split("<button")[0];
    const on = around();
    open(false);
    expect(around()).toBe(on);
  });

  it("search finds it by its English name too, as it does a setting", async () => {
    const { getCommands } = await import("../../src/ui/commands/registry.js");
    const c = getCommands().find((x) => x.id === COPY);
    if (!c) throw new Error("no command");
    Object.defineProperty(c, "title", { value: "KI-App-Einrichtung kopieren" });
    const agents = { id: "agents", title: "x", tab: "app", order: 1, actions: [COPY] } as const;
    expect(actionsFound(agents, "einrichtung")).toEqual([COPY]);
    expect(actionsFound(agents, "setup")).toEqual([COPY]);
  });

  it("search finds it by its name, never by a filter", () => {
    const agents = { id: "agents", title: "x", tab: "app", order: 1, actions: [COPY] } as const;
    expect(actionsFound(agents, "")).toEqual([COPY]);
    expect(actionsFound(agents, "ai setup")).toEqual([COPY]);
    expect(actionsFound(agents, "volume")).toEqual([]);
    expect(actionsFound(agents, "@changed")).toEqual([]);
    expect(actionsFound({ ...agents, actions: ["not.registered"] }, "")).toEqual([]);
  });
});
