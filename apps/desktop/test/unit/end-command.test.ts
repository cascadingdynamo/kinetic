/** How a command without a window ends (main/end-command.ts, #695), and that none ends another way. */
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkOptOuts, isUiScript, stripComments, UI_DIR, uiFiles } from "./look-scan.js";

const electron = vi.hoisted(() => ({ ready: true, exits: [] as number[] }));
vi.mock("electron", () => ({
  app: { isReady: () => electron.ready, exit: (code: number) => electron.exits.push(code) },
}));

const { endCommand } = await import("../../src/main/end-command.js");

beforeEach(() => {
  electron.ready = true;
  electron.exits = [];
});

describe("endCommand", () => {
  it("never exits inside the ready event: only a later turn of the event loop does", async () => {
    endCommand(2);
    // a command that waits for nothing gets here with only microtasks and ticks, all inside ready
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise<void>((resolve) => process.nextTick(resolve));
    expect(electron.exits).toEqual([]);
    await vi.waitFor(() => expect(electron.exits).toEqual([2]));
  });

  it("exits at once before ready, so Electron never starts on the default profile", () => {
    electron.ready = false;
    endCommand(2);
    expect(electron.exits).toEqual([2]);
  });
});

const SRC = join(UI_DIR, "..");
const ENDS = /\b(?:app|process)\s*\.\s*(?:exit|quit|reallyExit|abort)\b/;

/** Files that may end the process themselves. */
const ENDERS: Record<string, string> = {
  "diagnostics/capture.ts": "a crash: ends with 70 after its report",
  "main/bundler/worker.ts": "a process of its own in Node mode, not Electron's main process",
  "main/end-command.ts": "the one ending of a command without a window",
  "main/end-run.ts": "the window app's ending",
  "main/mcp-bridge.cjs": "plain Node, not Electron",
  "main/index.ts": "the window app that could not start, checked below",
  "main/window-app.ts": "the window app",
};

describe("a command without a window has one ending", () => {
  it("only the listed files may end the process", () => {
    const found = uiFiles(/./, SRC)
      .filter(isUiScript)
      .filter((f) => ENDS.test(stripComments(readFileSync(f, "utf8"), "ts")))
      .map((f) => relative(SRC, f).split(sep).join("/"));
    expect(
      checkOptOuts(found, ENDERS),
      "A command returns its exit code and endCommand (main/end-command.ts) ends it: app.exit " +
        "inside Electron's ready event can crash on Windows (#695).",
    ).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("index.ts itself ends only a window app that could not start", () => {
    const code = stripComments(readFileSync(join(SRC, "main/index.ts"), "utf8"), "ts");
    const [windowApp, commands, ...rest] = code.split("} else {");
    expect(rest).toEqual([]);
    expect(windowApp).toMatch(ENDS);
    expect(commands).toContain("endCommand(");
    expect(commands).not.toMatch(ENDS);
  });
});
