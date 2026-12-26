/**
 * The shell's mount setup (App's effect). connectProject subscribes to project payloads, and the
 * preload sends "project:listening" with that subscription: the release smoke check's "the shell
 * has mounted" signal. So it must come after every other setup call, or a setup that throws on
 * start in a packaged build would still pass the smoke check.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let failing: string | undefined;

/** A setup call that records itself, throws when it is the failing one, and returns a disposer. */
const step =
  (name: string) =>
  (..._args: unknown[]) => {
    calls.push(name);
    if (failing === name) throw new Error(`${name} failed`);
    return () => calls.push(`off ${name}`);
  };

vi.mock("../../src/ui/commands/project.js", () => ({
  registerProjectCommands: step("registerProjectCommands"),
}));
vi.mock("../../src/ui/panels/preview/commands.js", () => ({
  registerPlaybackCommands: step("registerPlaybackCommands"),
}));
vi.mock("../../src/ui/panels/code/commands.js", () => ({
  registerCodeViewerCommands: step("registerCodeViewerCommands"),
}));
vi.mock("../../src/ui/code-editor/commands.js", () => ({
  registerCodeEditorCommands: step("registerCodeEditorCommands"),
}));
vi.mock("../../src/ui/editing/commands.js", () => ({
  registerKeyframeCommands: step("registerKeyframeCommands"),
}));
vi.mock("../../src/ui/panels/timeline/commands.js", () => ({
  registerTimelineCommands: step("registerTimelineCommands"),
}));
vi.mock("../../src/ui/panels/assets/commands.js", () => ({
  registerAssetsCommands: step("registerAssetsCommands"),
}));
vi.mock("../../src/ui/panels/sound/commands.js", () => ({
  registerSoundCommands: step("registerSoundCommands"),
}));
vi.mock("../../src/ui/panels/preview/playback.js", () => ({
  startPlayback: step("startPlayback"),
}));
vi.mock("../../src/ui/command-errors.js", () => ({
  installCommandErrorReporter: step("installCommandErrorReporter"),
}));
vi.mock("../../src/ui/output/events.js", () => ({
  watchChecksForOutput: step("watchChecksForOutput"),
  watchMainForOutput: step("watchMainForOutput"),
}));
vi.mock("../../src/ui/output/status.js", () => ({
  registerOutputStatus: step("registerOutputStatus"),
}));
vi.mock("../../src/ui/settings/restart-status.js", () => ({
  registerRestartStatus: step("registerRestartStatus"),
}));
vi.mock("../../src/ui/updates/update-status.js", () => ({
  registerUpdateStatus: step("registerUpdateStatus"),
}));
vi.mock("../../src/ui/drafts/draft-status.js", () => ({
  registerDraftStatus: step("registerDraftStatus"),
}));
vi.mock("../../src/ui/solo-status.js", () => ({
  registerSoloStatus: step("registerSoloStatus"),
}));
vi.mock("../../src/ui/commands/registry.js", () => ({
  installKeyHandler: step("installKeyHandler"),
}));
vi.mock("../../src/ui/checks/builtin-sources.js", () => ({
  registerBuiltInCheckSources: step("registerBuiltInCheckSources"),
}));
vi.mock("../../src/ui/extension-api/host.js", () => ({
  createKineticApi: (owner: string) => ({ owner }),
}));
vi.mock("../../src/ui/windows/index.js", () => ({
  startWindows: step("startWindows"),
}));
vi.mock("../../src/ui/project.js", () => ({
  connectProject: step("connectProject"),
}));

let languageNotice: unknown = null;
vi.mock("../../src/ui/settings/language.js", () => ({
  takeLanguageNotice: () => {
    const n = languageNotice;
    languageNotice = null;
    return n;
  },
}));

const { startShell } = await import("../../src/ui/shell/start.js");
const { startCore } = await import("../../src/ui/shell/core.js");

beforeEach(() => {
  calls.length = 0;
  failing = undefined;
  vi.stubGlobal("window", {
    addEventListener() {},
    removeEventListener() {},
    kinetic: {
      imports: { onWrite: () => () => {}, onJobs: () => () => {} },
      exports: { onState: () => () => {}, state: async () => null },
      settings: {
        notice: () => {
          calls.push("settings.notice");
          if (failing === "settings.notice") throw new Error("notice failed");
          return Promise.resolve(undefined);
        },
        onNotice: step("settings.onNotice"),
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("shell start", () => {
  it("connects the project (the smoke signal) after every other setup call", () => {
    startShell(() => {});
    expect(calls.at(-1)).toBe("connectProject");
    expect(calls).toEqual(
      expect.arrayContaining([
        "watchChecksForOutput",
        "watchMainForOutput",
        "settings.notice",
        "settings.onNotice",
        "installKeyHandler",
        "startWindows",
      ]),
    );
  });

  it.each([
    "startPlayback",
    "installKeyHandler",
    "startWindows",
    "watchChecksForOutput",
    "watchMainForOutput",
    "settings.notice",
    "settings.onNotice",
  ])("sends no smoke signal when %s throws", (name) => {
    failing = name;
    expect(() => startShell(() => {})).toThrow(`${name.replace("settings.", "")} failed`);
    expect(calls).not.toContain("connectProject");
  });

  it("toasts the page's own language notice first, once", () => {
    languageNotice = { key: "settings.notice.languageUnavailable", language: "Deutsch" };
    const toasts: string[] = [];
    startShell((text) => toasts.push(text));
    expect(toasts).toEqual(["Language “Deutsch” isn't available; using English"]);
    startShell((text) => toasts.push(text));
    expect(toasts).toHaveLength(1);
  });

  it("disposes everything it set up, the project connection first", () => {
    const stop = startShell(() => {});
    calls.length = 0;
    stop();
    expect(calls[0]).toBe("off connectProject");
    expect(calls).toContain("off startPlayback");
    expect(calls).toContain("off startWindows");
    // Kinetic's own commands, check sources and status items (core.ts) and the default commands
    // (Undo, Redo...) live for the page: main.tsx registers them before any extension starts, so
    // an extension can't take their ids or keys
    expect(calls).not.toContain("off registerProjectCommands");
    expect(calls).not.toContain("off registerBuiltInCheckSources");
    // the default commands (Undo, Redo...) live for the page: main.tsx registers them before
    // any extension starts, so an extension can't take their keys
    expect(calls).not.toContain("off registerDefaultCommands");
    expect(calls).toContain("off settings.onNotice");
    expect(calls).toContain("off watchMainForOutput");
  });
});

describe("core start (before any extension)", () => {
  it("registers Kinetic's own commands, check sources and status items, and removes them", () => {
    const stop = startCore();
    expect(calls).toEqual([
      "registerProjectCommands",
      "registerPlaybackCommands",
      "registerCodeViewerCommands",
      "registerCodeEditorCommands",
      "registerKeyframeCommands",
      "registerTimelineCommands",
      "registerAssetsCommands",
      "registerSoundCommands",
      "registerOutputStatus",
      "registerRestartStatus",
      "registerUpdateStatus",
      "registerDraftStatus",
      "registerSoloStatus",
      "registerBuiltInCheckSources",
    ]);
    calls.length = 0;
    stop();
    expect(calls).toEqual([
      "off registerBuiltInCheckSources",
      "off registerSoloStatus",
      "off registerDraftStatus",
      "off registerUpdateStatus",
      "off registerRestartStatus",
      "off registerOutputStatus",
      "off registerSoundCommands",
      "off registerAssetsCommands",
      "off registerTimelineCommands",
      "off registerKeyframeCommands",
      "off registerCodeEditorCommands",
      "off registerCodeViewerCommands",
      "off registerPlaybackCommands",
      "off registerProjectCommands",
    ]);
  });

  it("removes what it registered when one step throws", () => {
    failing = "registerOutputStatus";
    expect(() => startCore()).toThrow("registerOutputStatus failed");
    expect(calls).toContain("off registerPlaybackCommands");
    expect(calls).toContain("off registerProjectCommands");
  });
});

describe("a failed core start", () => {
  it("stops the shell before the smoke signal, so the smoke run fails", () => {
    failing = "registerPlaybackCommands";
    expect(() => startCore()).toThrow();
    failing = undefined;
    calls.length = 0;
    expect(() => startShell(() => {})).toThrow("core");
    expect(calls).not.toContain("connectProject");
    failing = undefined;
    startCore();
    calls.length = 0;
    expect(() => startShell(() => {})()).not.toThrow();
    expect(calls).toContain("connectProject");
  });
});
