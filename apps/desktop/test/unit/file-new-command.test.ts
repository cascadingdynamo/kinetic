/** File → New Project… (Ctrl+N) and the start screen's button (#59). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES } from "../../src/shared/machine-facts.js";
import { registerOverlay } from "../../src/ui/commands/overlay-registry.js";
import { getOverlay, setOverlay } from "../../src/ui/commands/overlays.js";
import { registerProjectCommands } from "../../src/ui/commands/project.js";
import {
  availableCommands,
  getCommands,
  matchShortcut,
  menuCommands,
  RESERVED_SHORTCUTS,
  runCommand,
} from "../../src/ui/commands/registry.js";
import { StartScreen } from "../../src/ui/shell/StartScreen.js";
import { useStore } from "../../src/ui/store.js";

vi.mock("../../src/ui/project.js", async (orig) => ({
  ...(await orig<typeof import("../../src/ui/project.js")>()),
  useRecent: () => [],
  useStartFailure: () => null,
}));

declare module "../../src/ui/commands/overlay-registry.js" {
  interface OverlayIds {
    other: true;
  }
}

const offs: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal("window", {
    kinetic: { app: { facts: FACT_PROFILES["ubuntu-based"] }, state: { get: async () => ({}) } },
  });
  offs.push(registerProjectCommands());
  offs.push(registerOverlay({ id: "newProject", component: () => null }));
  offs.push(registerOverlay({ id: "other", component: () => null }));
  useStore.setState({ project: null });
});
afterEach(() => {
  setOverlay(null);
  for (const off of offs.splice(0).reverse()) off();
  vi.unstubAllGlobals();
});

describe("file.new", () => {
  it("is File → New Project… on Ctrl+N, first in the File menu, and not reserved", () => {
    const c = getCommands().find((x) => x.id === "file.new");
    expect(c?.category).toBe("File");
    expect(c?.shortcut).toBe("Ctrl+N");
    expect(c?.opens).toBe(true);
    expect(RESERVED_SHORTCUTS).not.toContain("Ctrl+N");
    expect(menuCommands("File")[0]?.id).toBe("file.new");
  });

  it("works on the start screen: no project needed, listed and bound to its key", () => {
    const c = getCommands().find((x) => x.id === "file.new");
    expect(c?.needsProject).not.toBe(true);
    expect(c?.when).toBeUndefined();
    expect(availableCommands().map((x) => x.id)).toContain("file.new");
    expect(
      matchShortcut({
        key: "n",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)?.id,
    ).toBe("file.new");
  });

  it("opens the New Project dialog, replacing any other overlay", async () => {
    await runCommand("file.new");
    expect(getOverlay()).toBe("newProject");
    setOverlay("other");
    await runCommand("file.new");
    expect(getOverlay()).toBe("newProject");
  });
});

describe("the start screen", () => {
  it("has New Project… as the primary button before a plain Open Project…", () => {
    const html = renderToStaticMarkup(createElement(StartScreen));
    const buttons = [...html.matchAll(/<button\b([^>]*)>(.*?)<\/button>/g)].map((m) => ({
      attrs: m[1] ?? "",
      text: m[2],
    }));
    expect(buttons.map((b) => b.text).slice(0, 2)).toEqual(["New Project…", "Open Project…"]);
    expect(buttons[0]?.attrs).toContain("primary");
    expect(buttons[1]?.attrs).not.toContain("primary");
  });
});
