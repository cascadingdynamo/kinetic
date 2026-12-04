import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../../src/shared/strings/index.js";
import { shownTexts, smokeReading } from "../../src/ui/smoke-texts.js";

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
