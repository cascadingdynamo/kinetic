import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../src/shared/strings/index.js";
import { shownTexts, smokeReading, smokeSettings } from "../../src/ui/smoke-texts.js";

afterEach(() => setLocale("en", null));

describe("shownTexts (what the release smoke check reads from the page)", () => {
  it("gives each key's text in the current language, English for a key the language lacks", () => {
    setLocale("en-GB", { "layout.tab.maximize": "Maximise" });
    expect(shownTexts(["layout.tab.maximize", "layout.tab.restore"])).toEqual({
      "layout.tab.maximize": "Maximise",
      "layout.tab.restore": "Restore Size",
    });
  });

  it("gives null for a key that does not exist, and never throws", () => {
    expect(shownTexts(["no.such.key"])).toEqual({ "no.such.key": null });
  });
});

describe("smokeReading", () => {
  it("also gives the built-in English text of each key", () => {
    setLocale("en-GB", { "layout.tab.maximize": "Maximise" });
    expect(smokeReading(["layout.tab.maximize", "no.such.key"])).toEqual({
      texts: { "layout.tab.maximize": "Maximise", "no.such.key": null },
      english: { "layout.tab.maximize": "Maximize", "no.such.key": null },
    });
  });
});

describe("smokeSettings (#120: the smoke check opens Settings in its own window)", () => {
  it("opens Settings and answers opened once its window has drawn it", async () => {
    let polls = 0;
    const open = vi.fn();
    const r = await smokeSettings({
      open,
      drawn: () => ++polls >= 3,
      boundMs: 1000,
      wait: async () => {},
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(r).toBe("opened");
  });

  it("gives up at its bound and says so", async () => {
    let now = 0;
    const r = await smokeSettings({
      open: () => {},
      drawn: () => false,
      boundMs: 200,
      wait: async (ms) => {
        now += ms;
      },
      now: () => now,
    });
    expect(r).toBe("not drawn within 0.2 s");
  });

  it("says why when opening throws", async () => {
    const r = await smokeSettings({
      open: () => {
        throw new Error("no opener");
      },
      drawn: () => true,
      boundMs: 200,
      wait: async () => {},
    });
    expect(r).toBe("not opened: no opener");
  });
});
