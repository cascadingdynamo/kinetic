/**
 * The page says its language (#255, WCAG 2.2 SC 3.1.1): `<html lang>` and `dir` follow the
 * strings language at start and on every change, in one place (`ui/page-language.ts`); every
 * extra window copies the main document's and keeps them in step (`ui/windows/mount.ts`). The
 * real windows: test/integration/app-english-uk.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale, subscribeLocale } from "../../src/shared/strings/index.js";
import { localeDirection } from "../../src/shared/strings/languages.js";
import { followPageLanguage } from "../../src/ui/page-language.js";

afterEach(() => setLocale("en", null));

describe("the page's language (#255)", () => {
  it("each language's direction", () => {
    expect(localeDirection("en")).toBe("ltr");
    expect(localeDirection("en-GB")).toBe("ltr");
    expect(localeDirection("de")).toBe("ltr");
    expect(localeDirection("ar")).toBe("rtl");
    expect(localeDirection("he")).toBe("rtl");
    expect(localeDirection("fa")).toBe("rtl");
    expect(localeDirection("not a tag")).toBe("ltr");
  });

  it("<html lang> and dir follow the strings language, now and on every change", () => {
    const html = { lang: "en", dir: "" };
    const doc = { documentElement: html } as unknown as Document;
    setLocale("en-GB", {});
    const stop = followPageLanguage(doc);
    expect(html).toEqual({ lang: "en-GB", dir: "ltr" });
    setLocale("ar", {});
    expect(html).toEqual({ lang: "ar", dir: "rtl" });
    // a language with no table is English
    setLocale("de", null);
    expect(html).toEqual({ lang: "en", dir: "ltr" });
    stop();
    setLocale("fr", {});
    expect(html.lang).toBe("en");
  });

  // review M4: one listener that throws stops neither the others nor setLocale
  it("a listener that throws stops neither the others nor setLocale", async () => {
    const thrown: unknown[] = [];
    const onError = (e: unknown) => thrown.push(e);
    process.on("uncaughtException", onError);
    const broken = subscribeLocale(() => {
      throw new Error("broken listener");
    });
    const heard = vi.fn();
    const fine = subscribeLocale(heard);
    try {
      expect(() => setLocale("en-GB", {})).not.toThrow();
      expect(heard).toHaveBeenCalledWith("en-GB");
      await new Promise((r) => setTimeout(r, 0));
      expect(thrown).toHaveLength(1);
    } finally {
      broken();
      fine();
      process.off("uncaughtException", onError);
    }
  });
});
