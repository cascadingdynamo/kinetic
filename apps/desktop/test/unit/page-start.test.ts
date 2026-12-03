/** The page's start order: every step runs even when one before it fails, and the window renders. */
import { describe, expect, it } from "vitest";
import { type PageStart, startPage } from "../../src/ui/page-start.js";

function page(over: Partial<PageStart> = {}) {
  const calls: string[] = [];
  let gone = false;
  const s: PageStart = {
    loadSettings: async () => void calls.push("settings"),
    loadLanguage: async () => void calls.push("language"),
    startCore: () => void calls.push("core"),
    startExtensions: () => void calls.push("extensions"),
    render: () => void calls.push("render"),
    failed: (step) => void calls.push(`failed ${step}`),
    disposed: () => gone,
    ...over,
  };
  return { s, calls, unmount: () => (gone = true) };
}

describe("startPage", () => {
  it("loads settings, then the language, starts the core and extensions, then renders", async () => {
    const { s, calls } = page();
    await startPage(s);
    expect(calls).toEqual(["settings", "language", "core", "extensions", "render"]);
  });

  it("a load that rejects is logged and the window still renders", async () => {
    for (const which of ["loadSettings", "loadLanguage"] as const) {
      const p = page({ [which]: () => Promise.reject(new Error("boom")) });
      await startPage(p.s);
      expect(p.calls).toContain(`failed ${which === "loadSettings" ? "settings" : "language"}`);
      expect(p.calls.at(-1)).toBe("render");
    }
    const sync = page({
      loadSettings: () => {
        throw new Error("sync boom");
      },
    });
    await startPage(sync.s);
    expect(sync.calls).toEqual(["failed settings", "language", "core", "extensions", "render"]);
  });

  it("a throwing core or extension start is logged; the rest goes on", async () => {
    const p = page({
      startCore: () => {
        throw new Error("core");
      },
      startExtensions: () => {
        throw new Error("ext");
      },
    });
    await startPage(p.s);
    expect(p.calls).toEqual(["settings", "language", "failed core", "failed extensions", "render"]);
  });

  it("after an unmount during the loads, nothing more runs and nothing renders", async () => {
    let release = () => {};
    const p = page({ loadLanguage: () => new Promise<void>((r) => (release = r)) });
    const done = startPage(p.s);
    await Promise.resolve();
    p.unmount();
    release();
    await done;
    expect(p.calls).toEqual(["settings"]);
  });
});
